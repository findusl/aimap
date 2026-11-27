//! Verifies BT 031 in 2_backend-tests/bt-031-ai-provider-transport-bounds.md.

use std::{io, time::Duration};

use tokio::{
	io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
	net::TcpListener,
	time::timeout,
};

use super::{DecisionClient, Failure, Question};

const RESPONSE_LIMIT: usize = 4_194_304;
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(5);

#[test]
fn only_http_endpoints_are_valid_configuration() {
	for url in ["http://localhost/decide", "https://localhost/decide"] {
		assert!(DecisionClient::new(url, EXCHANGE_TIMEOUT).is_ok());
	}
	assert!(matches!(
		DecisionClient::new("example://localhost/decide", EXCHANGE_TIMEOUT),
		Err(Failure::Configuration)
	));
}

#[tokio::test]
async fn accepts_a_valid_reply_at_the_aggregate_byte_limit() {
	let decision = reply_at_size(RESPONSE_LIMIT).await.unwrap();
	assert!((decision - 0.9).abs() < 1e-10);
}

#[tokio::test]
async fn rejects_a_valid_reply_one_byte_above_the_aggregate_limit() {
	let result = reply_at_size(RESPONSE_LIMIT + 1).await;
	assert!(matches!(result, Err(Failure::InvalidAnswer)), "{result:?}");
}

#[expect(
	clippy::too_many_lines,
	reason = "Join the real client request and the local response peer"
)]
async fn reply_at_size(bytes: usize) -> Result<f64, Failure> {
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let url = format!("http://{}/v1/systemone", listener.local_addr().unwrap());
	let client = DecisionClient::new(&url, EXCHANGE_TIMEOUT).unwrap();
	let (result, sent) = tokio::join!(
		client.probability(
			"Example invoice",
			Question::Noul {
				instructions: "Is this approved?"
			}
		),
		timeout(EXCHANGE_TIMEOUT, serve_chunked_reply(listener, bytes)),
	);
	if let Err(error) = sent.expect("the decision peer should finish") {
		assert!(
			matches!(result, Err(Failure::InvalidAnswer))
				&& matches!(error.kind(), io::ErrorKind::BrokenPipe | io::ErrorKind::ConnectionReset),
			"could not send the decision reply: {error}"
		);
	}
	result
}

#[expect(
	clippy::too_many_lines,
	reason = "Serve one complete request and a framed multi-chunk reply"
)]
async fn serve_chunked_reply(listener: TcpListener, bytes: usize) -> io::Result<()> {
	let (peer, _) = listener.accept().await?;
	let mut request = BufReader::new(peer);
	let mut line = String::new();
	request.read_line(&mut line).await?;
	assert!(line.starts_with("POST /v1/systemone "));
	let mut request_length = None;
	while !line.is_empty() && line != "\r\n" {
		line.clear();
		request.read_line(&mut line).await?;
		if let Some(length) = line.to_ascii_lowercase().strip_prefix("content-length:") {
			request_length = Some(length.trim().parse().unwrap());
		}
	}
	request.read_exact(&mut vec![0; request_length.unwrap()]).await?;
	let mut peer = request.into_inner();
	peer.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n")
		.await?;
	let mut body = br#"{"answers":{"0":{"type":"noul","noul":0.9}}}"#.to_vec();
	body.resize(bytes, b' ');
	for part in body.chunks(256 * 1024) {
		peer.write_all(format!("{:x}\r\n", part.len()).as_bytes()).await?;
		peer.write_all(part).await?;
		peer.write_all(b"\r\n").await?;
	}
	peer.write_all(b"0\r\n\r\n").await
}
