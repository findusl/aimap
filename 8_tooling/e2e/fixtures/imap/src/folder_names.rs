use base64::{
	alphabet::Alphabet,
	engine::general_purpose::{GeneralPurpose, NO_PAD},
	Engine as _,
};

const ALPHABET: Alphabet = match Alphabet::new("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,") {
	Ok(alphabet) => alphabet,
	Err(_) => panic!("invalid modified Base64 alphabet"),
};
const MODIFIED_BASE64: GeneralPurpose = GeneralPurpose::new(&ALPHABET, NO_PAD);

pub fn encode(path: &str) -> String {
	let mut wire = String::with_capacity(path.len());
	let mut shifted = Vec::new();
	for character in path.chars() {
		if (' '..='~').contains(&character) {
			append_shift(&mut wire, &mut shifted);
			if character == '&' {
				wire.push_str("&-");
			} else {
				wire.push(character);
			}
		} else {
			for unit in character.encode_utf16(&mut [0; 2]) {
				shifted.extend(unit.to_be_bytes());
			}
		}
	}
	append_shift(&mut wire, &mut shifted);
	wire
}

fn append_shift(wire: &mut String, shifted: &mut Vec<u8>) {
	if !shifted.is_empty() {
		wire.push('&');
		wire.push_str(&MODIFIED_BASE64.encode(shifted.as_slice()));
		wire.push('-');
		shifted.clear();
	}
}

pub fn decode(wire: &str) -> Option<String> {
	if !wire.bytes().all(|byte| matches!(byte, b' '..=b'~')) {
		return None;
	}
	if !wire.contains('&') {
		return Some(wire.to_owned());
	}
	let mut path = String::with_capacity(wire.len());
	let mut remaining = wire;
	while let Some((plain, shift)) = remaining.split_once('&') {
		path.push_str(plain);
		let (encoded, suffix) = shift.split_once('-')?;
		if encoded.is_empty() {
			path.push('&');
		} else {
			let bytes = MODIFIED_BASE64.decode(encoded).ok()?;
			let pairs = bytes.chunks_exact(2);
			if !pairs.remainder().is_empty() {
				return None;
			}
			let units: Vec<_> = pairs.map(|pair| u16::from_be_bytes([pair[0], pair[1]])).collect();
			path.push_str(&String::from_utf16(&units).ok()?);
		}
		remaining = suffix;
	}
	path.push_str(remaining);
	(encode(&path) == wire).then_some(path)
}
