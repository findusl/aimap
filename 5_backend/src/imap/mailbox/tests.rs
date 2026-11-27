use tokio::{
	io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
	net::{TcpListener, TcpStream},
	task::JoinHandle,
};

use super::{Failure, Mailbox, MessageLocation, MoveResult, Settings};
use crate::imap::{Credentials, Security};

const FLAGS: (&str, &str) = ("UID FETCH 9 (UID FLAGS)", "* 1 FETCH (UID 9 FLAGS ())\r\n");
const MOVED: &str = "* OK [COPYUID 17 9 22] Moved\r\n* 1 EXPUNGE\r\n";
const SELECT_INBOX: (&str, &str) = (
	"SELECT INBOX",
	concat!(
		"* 2 EXISTS\r\n",
		"* OK [UIDVALIDITY 7] UIDs valid\r\n",
		"* 2 FETCH (UID 10 FLAGS (\\Deleted))\r\n",
	),
);

// BT 005 — 2_backend-tests/bt-005-imap-move-capability.md
#[tokio::test]
async fn uidplus_without_native_move_leaves_the_mailbox_untouched() {
	let mark_read = ("UID STORE 9 +FLAGS (\\Seen)", "* 1 FETCH (UID 9 FLAGS (\\Seen))\r\n");
	for capabilities in ["IMAP4rev1 IDLE UIDPLUS", "IMAP4rev1 IMAP4rev2 IDLE UIDPLUS ENABLE"] {
		let (mut mailbox, peer) = connect_peer(capabilities, &[FLAGS, mark_read]).await;
		let source = MessageLocation::inbox(7, 9);
		let moved = mailbox.move_message(&source, "Archive").await;
		let read = mailbox.mark_read(&source).await;
		peer.await.unwrap();
		assert_eq!(moved, Err(Failure::MoveUnsupported), "{capabilities}");
		assert!(read.unwrap());
	}
}

// BT 005 — 2_backend-tests/bt-005-imap-move-capability.md
#[tokio::test]
async fn uses_native_move_when_the_active_protocol_provides_it() {
	let move_uid = ("UID MOVE 9 Archive", MOVED);
	for capabilities in ["IMAP4rev1 IDLE UIDPLUS MOVE", "IMAP4rev2"] {
		let (mut mailbox, peer) = connect_peer(capabilities, &[move_uid]).await;
		let moved = mailbox.move_message(&MessageLocation::inbox(7, 9), "Archive").await;
		peer.await.unwrap();
		assert_eq!(
			moved.unwrap(),
			MoveResult::Moved(MessageLocation {
				folder: "Archive".into(),
				uid_validity: 17,
				uid: 22
			}),
		);
	}
}

// BT 004 — 2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md
#[tokio::test]
async fn moves_to_a_legacy_folder_in_a_dual_revision_session() {
	let capabilities = "IMAP4rev1 IMAP4rev2 IDLE ENABLE UIDPLUS MOVE";
	let list = ("LIST \"\" *", "* LIST () \"/\" Work/R&-D/&ZeVnLIqe-\r\n");
	let move_uid = ("UID MOVE 9 Work/R&-D/&ZeVnLIqe-", MOVED);
	let (mut mailbox, peer) = connect_peer(capabilities, &[list, move_uid]).await;
	let destination = "Work/R&D/日本語";
	let moved = mailbox.move_message(&MessageLocation::inbox(7, 9), destination).await;
	peer.await.unwrap();
	assert_eq!(
		moved.unwrap(),
		MoveResult::Moved(MessageLocation {
			folder: destination.into(),
			uid_validity: 17,
			uid: 22,
		})
	);
}

enum LiteralReply {
	Reject,
	Continue,
	ContinueAfterUnrelatedBad,
}

const LOGIN_USERNAME: &str = "test-user";
const LOGIN_PASSWORD: &str = "café";
const LOGIN_CAPABILITIES: &str = "* CAPABILITY IMAP4rev1\r\n";

// BT 008 — 2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md
#[tokio::test]
async fn login_waits_for_literal_continuation_or_matching_rejection() {
	let results = [
		connect_literal_peer(LiteralReply::Reject).await,
		connect_literal_peer(LiteralReply::Continue).await,
		connect_literal_peer(LiteralReply::ContinueAfterUnrelatedBad).await,
	];
	assert_eq!(results, [Err(Failure::LoginFailed), Ok(()), Ok(())]);
}

async fn connect_literal_peer(reply: LiteralReply) -> Result<(), Failure> {
	let credentials = Credentials {
		username: LOGIN_USERNAME,
		password: LOGIN_PASSWORD,
	};
	let (listener, settings) = listen_loopback(Some(credentials)).await;
	let peer = tokio::spawn(serve_literal_peer(listener, reply));
	let result = Mailbox::connect(&settings).await.map(drop);
	peer.await.unwrap();
	result
}

async fn serve_literal_peer(listener: TcpListener, reply: LiteralReply) {
	let (stream, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* OK Test IMAP peer ready\r\n").await.unwrap();
	reply_to(&mut stream, "CAPABILITY", LOGIN_CAPABILITIES).await;
	let prefix = format!("LOGIN {LOGIN_USERNAME} {{{}}}", LOGIN_PASSWORD.len());
	let tag = read_command(&mut stream, &prefix).await;
	match reply {
		LiteralReply::Reject => reject_literal(&mut stream, &tag).await,
		LiteralReply::Continue => accept_literal(&mut stream, &tag, false).await,
		LiteralReply::ContinueAfterUnrelatedBad => accept_literal(&mut stream, &tag, true).await,
	}
}

async fn reject_literal(stream: &mut BufReader<TcpStream>, tag: &str) {
	let refusal = format!("{tag} BAD Literal refused\r\n");
	stream.write_all(refusal.as_bytes()).await.unwrap();
	stream.shutdown().await.unwrap();
	assert_eq!(
		stream.read(&mut [0]).await.unwrap(),
		0,
		"Client sent bytes without continuation"
	);
}

async fn accept_literal(stream: &mut BufReader<TcpStream>, tag: &str, unrelated_bad: bool) {
	if unrelated_bad {
		let other_tag = if tag == "Z999" { "Z998" } else { "Z999" };
		let unrelated_reply = format!("{other_tag} BAD Unrelated completion\r\n");
		stream.write_all(unrelated_reply.as_bytes()).await.unwrap();
	}
	stream.write_all(b"+ Send literal\r\n").await.unwrap();
	expect_login_literal(stream).await;
	let completed = format!("{tag} OK LOGIN completed\r\n");
	stream.write_all(completed.as_bytes()).await.unwrap();
	reply_to(stream, "CAPABILITY", LOGIN_CAPABILITIES).await;
}

async fn expect_login_literal(stream: &mut BufReader<TcpStream>) {
	let expected = format!("{LOGIN_PASSWORD}\r\n");
	let mut literal = vec![0; expected.len()];
	stream.read_exact(&mut literal).await.unwrap();
	assert!(
		literal == expected.as_bytes(),
		"Client sent incorrect literal bytes or command terminator"
	);
}

async fn listen_loopback(credentials: Option<Credentials<'static>>) -> (TcpListener, Settings<'static>) {
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let settings = Settings {
		host: "127.0.0.1",
		port: listener.local_addr().unwrap().port(),
		security: Security::Unencrypted,
		credentials,
	};
	(listener, settings)
}

async fn connect_peer(capabilities: &str, actions: &[(&'static str, &'static str)]) -> (Mailbox, JoinHandle<()>) {
	let (listener, settings) = listen_loopback(None).await;
	let capability_data = format!("* CAPABILITY {capabilities}\r\n");
	let peer = tokio::spawn(serve_peer(listener, capability_data, actions.to_vec()));
	(Mailbox::connect(&settings).await.unwrap(), peer)
}

async fn serve_peer(listener: TcpListener, capabilities: String, actions: Vec<(&str, &str)>) {
	let (stream, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* PREAUTH Test IMAP peer ready\r\n").await.unwrap();
	let opening = [("CAPABILITY", capabilities.as_str()), SELECT_INBOX, FLAGS];
	for (command, response) in opening.into_iter().chain(actions) {
		reply_to(&mut stream, command, response).await;
	}
}

async fn reply_to(stream: &mut BufReader<TcpStream>, expected: &str, responses: &str) {
	let tag = read_command(stream, expected).await;
	let reply = format!("{responses}{tag} OK Completed\r\n");
	stream.write_all(reply.as_bytes()).await.unwrap();
}

async fn read_command(stream: &mut BufReader<TcpStream>, expected: &str) -> String {
	let mut request = String::new();
	stream.read_line(&mut request).await.unwrap();
	let (tag, command) = request.strip_suffix("\r\n").unwrap().split_once(' ').unwrap();
	assert_eq!(command, expected);
	tag.to_owned()
}
