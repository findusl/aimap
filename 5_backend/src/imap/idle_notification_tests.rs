// BT 040 — 2_backend-tests/bt-040-idle-waits-for-new-mail.md

use std::{
	future::{Future, poll_fn},
	pin::pin,
	task::Poll,
	time::Duration,
};
use tokio::{
	io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
	net::{TcpListener, TcpStream},
	sync::oneshot,
	time::timeout,
};

use super::{Security, Session, Settings};

#[tokio::test]
async fn idle_wait_stays_pending_until_the_peer_reports_an_arrival() {
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let settings = Settings {
		host: "127.0.0.1",
		port: listener.local_addr().unwrap().port(),
		security: Security::Unencrypted,
		credentials: None,
	};
	let (release, held) = oneshot::channel();
	let peer = tokio::spawn(serve(listener, held));
	let mut session = Session::connect(&settings).await.unwrap();
	let mut wait = pin!(session.wait_for_change());

	// Poll while the peer is waiting on the gate, before it can send any update.
	let pending = poll_fn(|context| Poll::Ready(wait.as_mut().poll(context).is_pending())).await;
	assert!(pending, "the IDLE wait completed before the peer sent any update");

	release.send(()).unwrap();
	assert_eq!(
		timeout(Duration::from_secs(2), &mut wait)
			.await
			.expect("the wait should receive the scripted EXISTS"),
		Ok(())
	);
	peer.await.unwrap();
}

async fn serve(listener: TcpListener, held: oneshot::Receiver<()>) {
	let (socket, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(socket);
	stream.write_all(b"* PREAUTH Mailbox ready\r\n").await.unwrap();
	let capability = command_tag(&mut stream, "CAPABILITY").await;
	stream
		.write_all(format!("* CAPABILITY IMAP4rev1 IDLE\r\n{capability} OK Capability complete\r\n").as_bytes())
		.await
		.unwrap();
	let select = command_tag(&mut stream, "SELECT INBOX").await;
	stream
		.write_all(format!("* 0 EXISTS\r\n* OK [UIDVALIDITY 7] Inbox identity\r\n{select} OK Selected\r\n").as_bytes())
		.await
		.unwrap();
	command_tag(&mut stream, "IDLE").await;
	stream.write_all(b"+ Watching inbox\r\n").await.unwrap();
	if held.await.is_ok() {
		stream.write_all(b"* 1 EXISTS\r\n").await.unwrap();
	}
}

async fn command_tag(stream: &mut BufReader<TcpStream>, expected: &str) -> String {
	let mut line = String::new();
	stream.read_line(&mut line).await.unwrap();
	let (tag, command) = line
		.trim_end()
		.split_once(' ')
		.expect("an IMAP command begins with a tag");
	assert_eq!(command, expected);
	tag.to_owned()
}
