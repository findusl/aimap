// Included only when the coverage build links the LLVM profile runtime.
use std::{env, fs, io, net::SocketAddr, path::Path, sync::Mutex};

use axum::{Router, http::StatusCode, routing::post};

unsafe extern "C" {
	fn __llvm_profile_reset_counters();
	fn __llvm_profile_get_size_for_buffer() -> u64;
	fn __llvm_profile_write_buffer(buffer: *mut u8) -> i32;
}

#[derive(PartialEq)]
enum Phase {
	Preparation,
	Target,
	Captured,
}

static PHASE: Mutex<Phase> = Mutex::new(Phase::Preparation);

pub fn attach(router: Router, address: SocketAddr) -> Result<Router, super::Error> {
	let Some(profile) = env::var_os("AIMAP_FALLOW_PROFILE") else {
		return Ok(router);
	};
	if !address.ip().is_loopback() {
		return Err("Coverage requires a loopback deployment".into());
	}
	let token = uuid::Uuid::parse_str(&env::var("AIMAP_FALLOW_CONTROL")?)?;
	let prefix = format!("/__fallow/{token}");
	Ok(router.route(&format!("{prefix}/begin"), post(begin)).route(
		&format!("{prefix}/end"),
		post(|| async move { end(Path::new(&profile)) }),
	))
}

async fn begin() -> Result<StatusCode, StatusCode> {
	let mut phase = PHASE.lock().unwrap();
	if *phase != Phase::Preparation {
		return Err(StatusCode::CONFLICT);
	}
	// SAFETY: the profiling runtime in this instrumented binary owns its counters.
	unsafe { __llvm_profile_reset_counters() };
	*phase = Phase::Target;
	Ok(StatusCode::NO_CONTENT)
}

fn end(profile: &Path) -> Result<StatusCode, StatusCode> {
	let mut phase = PHASE.lock().unwrap();
	if *phase != Phase::Target {
		return Err(StatusCode::CONFLICT);
	}
	snapshot(profile).map_err(|error| {
		eprintln!("Could not capture target coverage: {error}");
		StatusCode::INTERNAL_SERVER_ERROR
	})?;
	*phase = Phase::Captured;
	Ok(StatusCode::NO_CONTENT)
}

fn snapshot(profile: &Path) -> io::Result<()> {
	// SAFETY: both runtime calls refer to the same binary's fixed profiling layout.
	let bytes = unsafe {
		let size = usize::try_from(__llvm_profile_get_size_for_buffer()).map_err(io::Error::other)?;
		let mut bytes = vec![0; size];
		if size == 0 || __llvm_profile_write_buffer(bytes.as_mut_ptr()) != 0 {
			return Err(io::Error::other("LLVM could not serialize backend counters"));
		}
		bytes
	};
	let pending = profile.with_extension(format!("{}.partial", uuid::Uuid::new_v4()));
	let publish = fs::write(&pending, bytes).and_then(|()| fs::hard_link(&pending, profile));
	let removed = fs::remove_file(pending);
	publish.and(removed)
}
