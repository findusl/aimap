use std::{
	env,
	path::Path,
	sync::{Arc, OnceLock},
};

use rustls_platform_verifier::BuilderVerifierExt;
use tokio::net::TcpStream;
use tokio_rustls::{
	TlsConnector,
	client::TlsStream,
	rustls::{
		ClientConfig, RootCertStore,
		crypto::ring,
		pki_types::{CertificateDer, ServerName, pem::PemObject},
	},
};

use super::Failure;

static CONNECTOR: OnceLock<Result<TlsConnector, Failure>> = OnceLock::new();

pub(super) async fn connect(host: &str, socket: TcpStream) -> Result<TlsStream<TcpStream>, Failure> {
	let name = ServerName::try_from(host.to_owned()).map_err(|_| Failure::Tls)?;
	let connector = CONNECTOR.get_or_init(connector).as_ref().map_err(|failure| *failure)?;
	connector.connect(name, socket).await.map_err(|_| Failure::Tls)
}

fn connector() -> Result<TlsConnector, Failure> {
	let builder = ClientConfig::builder_with_provider(Arc::new(ring::default_provider()))
		.with_safe_default_protocol_versions()
		.map_err(|_| Failure::Tls)?;
	let config = match env::var_os("AIMAP_IMAP_CA_FILE") {
		Some(path) => builder.with_root_certificates(read_roots(Path::new(&path))?),
		None => builder.with_platform_verifier().map_err(|_| Failure::Tls)?,
	};
	Ok(TlsConnector::from(Arc::new(config.with_no_client_auth())))
}

fn read_roots(path: &Path) -> Result<RootCertStore, Failure> {
	let mut roots = RootCertStore::empty();
	for cert in CertificateDer::pem_file_iter(path).map_err(|_| Failure::Tls)? {
		roots.add(cert.map_err(|_| Failure::Tls)?).map_err(|_| Failure::Tls)?;
	}
	if roots.is_empty() {
		return Err(Failure::Tls);
	}
	Ok(roots)
}
