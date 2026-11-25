mod decisions;

use std::convert::Infallible;
use std::env;
use std::error::Error;
use std::sync::{Arc, Mutex};

use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::CONTENT_TYPE;
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader, Stdout};
use tokio::net::TcpListener;

use decisions::{Command, Fixture};

type SharedFixture = Arc<Mutex<Fixture>>;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
	let host = env::var("AIMAP_DECIDER_BIND_HOST").unwrap_or_else(|_| "127.0.0.1".into());
	let port = env::var("AIMAP_DECIDER_PORT")
		.unwrap_or_else(|_| "43118".into())
		.parse()?;
	let listener = TcpListener::bind((host.as_str(), port)).await?;
	let fixture = SharedFixture::default();
	let mut stdout = io::stdout();
	send(&mut stdout, json!({"ready": {"port": listener.local_addr()?.port()}})).await?;

	tokio::select! {
		result = control(&mut stdout, &fixture) => result?,
		result = serve(listener, &fixture) => result?,
	}
	Ok(())
}

#[derive(Deserialize)]
struct ControlRequest {
	id: u64,
	#[serde(flatten)]
	command: Value,
}

async fn control(stdout: &mut Stdout, fixture: &SharedFixture) -> Result<(), Box<dyn Error>> {
	let mut lines = BufReader::new(io::stdin()).lines();
	while let Some(line) = lines.next_line().await? {
		let ControlRequest { id, command } = serde_json::from_str(&line)?;
		let response = match serde_json::from_value::<Command>(command) {
			Ok(command) => {
				let result = fixture.lock().unwrap().command(command);
				json!({"id": id, "result": result})
			}
			Err(error) => json!({"id": id, "error": error.to_string()}),
		};
		send(stdout, response).await?;
	}
	Ok(())
}

async fn send(stdout: &mut Stdout, value: Value) -> io::Result<()> {
	stdout.write_all(value.to_string().as_bytes()).await?;
	stdout.write_all(b"\n").await?;
	stdout.flush().await
}

async fn serve(listener: TcpListener, fixture: &SharedFixture) -> io::Result<()> {
	loop {
		let (stream, _) = listener.accept().await?;
		let fixture = Arc::clone(fixture);
		tokio::spawn(async move {
			let handler = service_fn(|request| respond(request, Arc::clone(&fixture)));
			// Hyper drops a pending HTTP/1 handler when the client disconnects.
			let _ = http1::Builder::new()
				.serve_connection(TokioIo::new(stream), handler)
				.await;
		});
	}
}

async fn respond(request: Request<Incoming>, fixture: SharedFixture) -> Result<Response<Full<Bytes>>, Infallible> {
	if request.method() != Method::POST || request.uri().path() != "/v1/systemone" {
		return Ok(response(
			StatusCode::NOT_FOUND,
			json!({"detail": "Unknown model endpoint"}),
		));
	}

	let Ok(body) = request.into_body().collect().await else {
		return Ok(response(
			StatusCode::BAD_REQUEST,
			json!({"detail": "Could not read decision request body"}),
		));
	};
	let result = match serde_json::from_slice(&body.to_bytes()) {
		Ok(payload) => fixture.lock().unwrap().prepare(payload),
		Err(error) => Err(error.to_string()),
	};
	let outcome = match result {
		Ok(request) => request.reply(&fixture).await,
		Err(detail) => Err(detail),
	};
	let (status, body) = match outcome {
		Ok(reply) => reply,
		Err(detail) => {
			fixture.lock().unwrap().record_error(detail.clone());
			(StatusCode::BAD_REQUEST, json!({"detail": detail}))
		}
	};
	Ok(response(status, body))
}

fn response(status: StatusCode, body: Value) -> Response<Full<Bytes>> {
	Response::builder()
		.status(status)
		.header(CONTENT_TYPE, "application/json")
		.body(Full::new(Bytes::from(body.to_string())))
		.unwrap()
}
