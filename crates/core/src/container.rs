//! Binary container used for cached meshes and for bulk HTTP responses.
//!
//! Layout: magic `WBC1`, u32 header length, JSON header, padding, then raw
//! little-endian blobs (8-byte aligned). The header has the form
//! `{"meta": …, "blobs": {"name": {"type": "f32", "offset": 0, "len": 12}}}`
//! where `offset` counts bytes from the start of the blob area and `len`
//! counts elements. Browsers can map typed arrays onto it without copying.

use anyhow::{ensure, Context, Result};
use serde_json::{json, Map, Value};

const MAGIC: &[u8; 4] = b"WBC1";

pub trait Element: Copy + 'static {
    const NAME: &'static str;
    const SIZE: usize = std::mem::size_of::<Self>();
    fn put(self, out: &mut Vec<u8>);
    fn get(bytes: &[u8]) -> Self;
}

macro_rules! element {
    ($t:ty, $name:literal) => {
        impl Element for $t {
            const NAME: &'static str = $name;
            fn put(self, out: &mut Vec<u8>) {
                out.extend_from_slice(&self.to_le_bytes());
            }
            fn get(bytes: &[u8]) -> Self {
                <$t>::from_le_bytes(bytes.try_into().expect("chunk size"))
            }
        }
    };
}
element!(f32, "f32");
element!(f64, "f64");
element!(u32, "u32");
element!(i16, "i16");
element!(u8, "u8");

#[derive(Default)]
pub struct Writer {
    blobs: Map<String, Value>,
    data: Vec<u8>,
}

impl Writer {
    pub fn add<T: Element>(&mut self, name: &str, values: &[T]) {
        while self.data.len() % 8 != 0 {
            self.data.push(0);
        }
        self.blobs.insert(name.into(), json!({"type": T::NAME, "offset": self.data.len(), "len": values.len()}));
        self.data.reserve(values.len() * T::SIZE);
        for v in values {
            v.put(&mut self.data);
        }
    }

    pub fn finish(self, meta: Value) -> Vec<u8> {
        let mut header = serde_json::to_vec(&json!({"meta": meta, "blobs": self.blobs})).expect("JSON header");
        while (8 + header.len()) % 8 != 0 {
            header.push(b' ');
        }
        let mut out = Vec::with_capacity(8 + header.len() + self.data.len());
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&(header.len() as u32).to_le_bytes());
        out.extend_from_slice(&header);
        out.extend_from_slice(&self.data);
        out
    }
}

pub struct Reader<'a> {
    pub meta: Value,
    blobs: Map<String, Value>,
    data: &'a [u8],
}

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Result<Self> {
        ensure!(bytes.len() >= 8 && &bytes[..4] == MAGIC, "Invalid data container");
        let len = u32::from_le_bytes(bytes[4..8].try_into()?) as usize;
        let header = bytes.get(8..8 + len).context("The data container is incomplete")?;
        let mut header: Value = serde_json::from_slice(header)?;
        let blobs = match header["blobs"].take() {
            Value::Object(m) => m,
            _ => Map::new(),
        };
        Ok(Self { meta: header["meta"].take(), blobs, data: &bytes[8 + len..] })
    }

    pub fn get<T: Element>(&self, name: &str) -> Result<Vec<T>> {
        let b = self.blobs.get(name).with_context(|| format!("Data block '{name}' is missing"))?;
        ensure!(b["type"] == T::NAME, "Datenblock '{name}' hat den falschen Typ");
        let offset = b["offset"].as_u64().unwrap_or(0) as usize;
        let len = b["len"].as_u64().unwrap_or(0) as usize;
        let bytes = len
            .checked_mul(T::SIZE)
            .and_then(|n| self.data.get(offset..offset.checked_add(n)?))
            .context("The data container is incomplete")?;
        Ok(bytes.chunks_exact(T::SIZE).map(T::get).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_truncation() {
        let mut w = Writer::default();
        w.add("a", &[1u8, 2, 3]);
        w.add("b", &[1.5f32, -2.0]);
        let bytes = w.finish(json!({"x": 1}));
        let r = Reader::new(&bytes).unwrap();
        assert_eq!(r.meta["x"], 1);
        assert_eq!(r.get::<u8>("a").unwrap(), [1, 2, 3]);
        assert_eq!(r.get::<f32>("b").unwrap(), [1.5, -2.0]);
        assert!(r.get::<f32>("a").is_err());
        assert!(Reader::new(&bytes[..bytes.len() - 4]).unwrap().get::<f32>("b").is_err());
    }
}
