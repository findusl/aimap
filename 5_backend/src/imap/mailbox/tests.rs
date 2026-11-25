use tokio::{
	io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
	net::{TcpListener, TcpStream},
	task::JoinHandle,
};

use super::{Failure, Mailbox, MessageLocation, MoveResult, Settings};
use crate::imap::Security;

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

async fn connect_peer(capabilities: &str, actions: &[(&'static str, &'static str)]) -> (Mailbox, JoinHandle<()>) {
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let settings = Settings {
		host: "127.0.0.1",
		port: listener.local_addr().unwrap().port(),
		security: Security::Unencrypted,
		credentials: None,
	};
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
	let mut request = String::new();
	stream.read_line(&mut request).await.unwrap();
	let (tag, command) = request.trim_end().split_once(' ').unwrap();
	assert_eq!(command, expected);
	let reply = format!("{responses}{tag} OK Completed\r\n");
	stream.write_all(reply.as_bytes()).await.unwrap();
}
