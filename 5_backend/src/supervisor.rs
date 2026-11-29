mod reconnect;
mod worker;

use std::{collections::HashMap, future::Future, sync::Arc};

use tokio::sync::{Mutex, watch};
use uuid::Uuid;

use crate::{
	Error,
	clock::RetryClock,
	imap,
	model::{ConnectionDraft, ConnectionSettings, MissingPassword, SavedConnection, State},
	store::ConnectionStore,
};

use self::worker::{Readiness, Worker};

type Slot = Arc<Mutex<Option<Worker>>>;

#[derive(Clone)]
pub(crate) struct Connections {
	store: ConnectionStore,
	slots: Arc<Mutex<HashMap<String, Slot>>>,
	retries: Option<RetryClock>,
}

pub(crate) enum ActionError {
	NotFound,
	DryRunDisabled,
	MissingPassword,
	Internal,
}

impl From<Error> for ActionError {
	fn from(_: Error) -> Self {
		Self::Internal
	}
}

impl From<MissingPassword> for ActionError {
	fn from(_: MissingPassword) -> Self {
		Self::MissingPassword
	}
}

impl Connections {
	pub(crate) async fn restore(store: ConnectionStore, retries: Option<RetryClock>) -> Result<Self, Error> {
		store.mark_recovering().await?;
		let mut slots = HashMap::new();
		for saved in store.list().await? {
			let worker = restore_worker(&store, &saved, retries.clone()).await?;
			slots.insert(saved.id, Arc::new(Mutex::new(worker)));
		}
		Ok(Self {
			store,
			slots: Arc::new(Mutex::new(slots)),
			retries,
		})
	}

	pub(crate) async fn list(&self) -> Result<Vec<SavedConnection>, ActionError> {
		Ok(self.store.list().await?)
	}

	pub(crate) async fn summary(&self, id: &str) -> Result<SavedConnection, ActionError> {
		self.store.summary(id).await?.ok_or(ActionError::NotFound)
	}

	pub(crate) async fn create(&self, draft: ConnectionDraft) -> Result<SavedConnection, ActionError> {
		let settings = draft.resolve(None)?;
		let id = Uuid::new_v4().to_string();
		let slot = Arc::new(Mutex::new(None));
		let mut worker = slot.lock().await;
		let mut slots = self.slots.lock().await;
		let settings = self.store.insert(id.clone(), settings).await?;
		// Publish the slot before list readers can submit a mutation for this ID.
		slots.insert(id.clone(), Arc::clone(&slot));
		drop(slots);
		let ready = self.launch(&id, &mut worker, settings);
		drop(worker);
		self.after_start(&id, &slot, Some(ready)).await
	}

	pub(crate) async fn update(&self, id: String, draft: ConnectionDraft) -> Result<SavedConnection, ActionError> {
		let slot = self.slot(&id).await?;
		let mut worker = slot.lock().await;
		let ready = self.apply_edit(&id, draft, &mut worker).await?;
		drop(worker);
		self.after_start(&id, &slot, ready).await
	}

	pub(crate) async fn set_active(&self, id: &str, active: bool) -> Result<SavedConnection, ActionError> {
		let slot = self.slot(id).await?;
		let mut worker = slot.lock().await;
		let ready = self.change_activity(id, active, &mut worker).await?;
		drop(worker);
		self.after_start(id, &slot, ready).await
	}

	pub(crate) async fn set_dry_run(&self, id: &str, enabled: bool) -> Result<SavedConnection, ActionError> {
		let slot = self.slot(id).await?;
		let mut worker = slot.lock().await;
		let (mut settings, state) = self.settings(id).await?;
		if settings.preview_revision.is_some() == enabled {
			return self.summary(id).await;
		}
		stop_worker(&mut worker).await?;
		let result = async {
			self.store.flush_sorting_outcomes(id).await?;
			self.store.set_dry_run(id, enabled).await
		}
		.await;
		match result {
			Ok(saved) => {
				settings.preview_revision = saved.preview_revision;
				*worker = self.running_worker(id, settings, saved.state);
				Ok(saved)
			}
			Err(error) => {
				*worker = self.resume(id, (settings, state)).await;
				Err(error.into())
			}
		}
	}

	pub(crate) async fn reprocess_dry_run(&self, id: &str) -> Result<(), ActionError> {
		let slot = self.slot(id).await?;
		let worker = slot.lock().await;
		if self.summary(id).await?.preview_revision.is_none() {
			return Err(ActionError::DryRunDisabled);
		}
		self.store.schedule_preview(id).await?;
		if let Some(worker) = worker.as_ref() {
			worker.reprocess();
		}
		Ok(())
	}

	pub(crate) async fn delete(&self, id: String) -> Result<(), ActionError> {
		let slot = self.slot(&id).await?;
		let mut worker = slot.lock().await;
		let previous = self.settings(&id).await?;
		self.replace_worker(&id, &mut worker, previous, self.store.delete(id.clone()))
			.await?;
		self.slots.lock().await.remove(&id);
		Ok(())
	}

	pub(crate) async fn test_saved(
		&self,
		id: &str,
		draft: ConnectionDraft,
	) -> Result<Result<(), imap::Failure>, ActionError> {
		let slot = self.slot(id).await?;
		let _guard = slot.lock().await;
		let (saved, _) = self.settings(id).await?;
		let settings = draft.resolve(saved.mailbox.password())?;
		Ok(settings.mailbox.test().await)
	}

	async fn slot(&self, id: &str) -> Result<Slot, ActionError> {
		self.slots.lock().await.get(id).cloned().ok_or(ActionError::NotFound)
	}

	async fn settings(&self, id: &str) -> Result<(ConnectionSettings, State), ActionError> {
		self.store.settings(id).await?.ok_or(ActionError::NotFound)
	}

	fn launch(
		&self,
		id: &str,
		worker: &mut Option<Worker>,
		settings: ConnectionSettings,
	) -> watch::Receiver<Readiness> {
		let started = Worker::spawn(
			self.store.clone(),
			id.to_owned(),
			settings.mailbox,
			settings.preview_revision,
			false,
			self.retries.clone(),
		);
		let ready = started.readiness.clone();
		*worker = Some(started);
		ready
	}

	async fn apply_edit(
		&self,
		id: &str,
		draft: ConnectionDraft,
		worker: &mut Option<Worker>,
	) -> Result<Option<watch::Receiver<Readiness>>, ActionError> {
		let (old, state) = self.settings(id).await?;
		let settings = draft.resolve(old.mailbox.password())?;
		if state == State::Stopped || old.mailbox == settings.mailbox {
			self.store.update(id.to_owned(), settings, false).await?;
			return Ok(None);
		}
		let write = self.store.update(id.to_owned(), settings, true);
		let settings = self.replace_worker(id, worker, (old, state), write).await?;
		Ok(Some(self.launch(id, worker, settings)))
	}

	async fn change_activity(
		&self,
		id: &str,
		active: bool,
		worker: &mut Option<Worker>,
	) -> Result<Option<watch::Receiver<Readiness>>, ActionError> {
		if active {
			return self.start(id, worker).await;
		}
		let previous = self.settings(id).await?;
		self.replace_worker(id, worker, previous, self.store.set_state(id, State::Stopped, None))
			.await?;
		Ok(None)
	}

	async fn replace_worker<T>(
		&self,
		id: &str,
		worker: &mut Option<Worker>,
		previous: (ConnectionSettings, State),
		write: impl Future<Output = Result<T, Error>>,
	) -> Result<T, ActionError> {
		stop_worker(worker).await?;
		let result = write.await;
		if result.is_err() {
			// The failed write left the old configuration in SQLite.
			*worker = self.resume(id, previous).await;
		}
		Ok(result?)
	}

	async fn resume(&self, id: &str, (settings, state): (ConnectionSettings, State)) -> Option<Worker> {
		let state = self.summary(id).await.map(|saved| saved.state).unwrap_or(state);
		self.running_worker(id, settings, state)
	}

	fn running_worker(&self, id: &str, settings: ConnectionSettings, state: State) -> Option<Worker> {
		state.needs_worker().then(|| {
			Worker::spawn(
				self.store.clone(),
				id.to_owned(),
				settings.mailbox,
				settings.preview_revision,
				state.enabled(),
				self.retries.clone(),
			)
		})
	}

	async fn start(
		&self,
		id: &str,
		worker: &mut Option<Worker>,
	) -> Result<Option<watch::Receiver<Readiness>>, ActionError> {
		let (settings, state) = self.settings(id).await?;
		if state.needs_worker()
			&& let Some(running) = worker.as_ref().filter(|worker| worker.running())
		{
			return Ok((state == State::Starting).then(|| running.readiness.clone()));
		}
		stop_worker(worker).await?;
		self.store.set_state(id, State::Starting, None).await?;
		Ok(Some(self.launch(id, worker, settings)))
	}

	async fn after_start(
		&self,
		id: &str,
		slot: &Slot,
		readiness: Option<watch::Receiver<Readiness>>,
	) -> Result<SavedConnection, ActionError> {
		if let Some(mut readiness) = readiness
			&& let Ok(result) = readiness.wait_for(|state| *state != Readiness::Pending).await
			&& *result == Readiness::StorageFailed
		{
			return Err(ActionError::Internal);
		}
		// A concurrent Stop or Delete can cancel an opening session. Wait for its write.
		let _guard = slot.lock().await;
		self.summary(id).await
	}
}

async fn restore_worker(
	store: &ConnectionStore,
	saved: &SavedConnection,
	retries: Option<RetryClock>,
) -> Result<Option<Worker>, Error> {
	if !saved.state.needs_worker() {
		return Ok(None);
	}
	let id = saved.id.clone();
	let settings = store.settings(&id).await?;
	let (settings, state) = settings.ok_or("Saved connection disappeared during startup")?;
	let worker = Worker::spawn(
		store.clone(),
		id,
		settings.mailbox,
		settings.preview_revision,
		state.enabled(),
		retries,
	);
	Ok(Some(worker))
}

async fn stop_worker(worker: &mut Option<Worker>) -> Result<(), ActionError> {
	if let Some(worker) = worker.take() {
		worker.stop().await?;
	}
	Ok(())
}

pub(crate) async fn complete_mutation<T: Send + 'static>(
	operation: impl Future<Output = Result<T, ActionError>> + Send + 'static,
) -> Result<T, ActionError> {
	// The accepted mutation owns its work even if the remote caller disconnects.
	tokio::spawn(operation).await.map_err(|_| ActionError::Internal)?
}
