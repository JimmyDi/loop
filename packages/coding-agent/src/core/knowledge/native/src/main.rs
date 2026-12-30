mod ocr;
mod regions;

use ort::{session::Session, value::Tensor};
use serde::Deserialize;
use std::{
    env,
    io::{self, BufRead, Write},
    path::Path,
};
use tokenizers::{PaddingParams, Tokenizer, TruncationParams};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "lowercase")]
enum Request {
    Embed { texts: Vec<String> },
    Rank { query: String, texts: Vec<String> },
}

struct Model {
    tokenizer: Tokenizer,
    session: Session,
}

impl Model {
    fn open(root: &Path, name: &str) -> Result<Self> {
        let mut tokenizer = Tokenizer::from_file(root.join(format!("{name}-tokenizer.json")))?;
        tokenizer.with_truncation(Some(TruncationParams {
            max_length: 512,
            ..Default::default()
        }))?;
        let pad_id = tokenizer.token_to_id("<pad>").ok_or("Missing pad token")?;
        tokenizer.with_padding(Some(PaddingParams {
            pad_id,
            ..Default::default()
        }));
        let threads = std::thread::available_parallelism().map_or(1, |n| n.get().min(4));
        let session = Session::builder()?
            .with_intra_threads(threads)?
            .commit_from_file(root.join(format!("{name}.onnx")))?;
        Ok(Self { tokenizer, session })
    }

    fn run(&mut self, texts: Vec<String>, query: Option<&str>) -> Result<Vec<Vec<f32>>> {
        if texts.is_empty() || texts.len() > 64 {
            return Err("Invalid batch".into());
        }
        let encodings = match query {
            Some(q) => self
                .tokenizer
                .encode_batch(texts.into_iter().map(|s| (q.to_owned(), s)).collect(), true)?,
            None => self.tokenizer.encode_batch(texts, true)?,
        };
        let shape = [encodings.len(), encodings[0].len()];
        let mut inputs = Vec::new();
        for input in &self.session.inputs {
            let mut values = Vec::with_capacity(shape[0] * shape[1]);
            for row in &encodings {
                let column = match input.name.as_str() {
                    "input_ids" => row.get_ids(),
                    "attention_mask" => row.get_attention_mask(),
                    "token_type_ids" => row.get_type_ids(),
                    _ => return Err("Unknown model input".into()),
                };
                values.extend(column.iter().map(|&id| i64::from(id)));
            }
            inputs.push((input.name.clone(), Tensor::from_array((shape, values))?));
        }
        let outputs = self.session.run(inputs)?;
        let (dimensions, values) = outputs[0].try_extract_tensor::<f32>()?;
        if query.is_some() {
            if values.len() != shape[0] {
                return Err("Invalid scores".into());
            }
            return Ok(values.iter().map(|&score| vec![score]).collect());
        }
        if dimensions.len() != 3
            || dimensions[0] != shape[0] as i64
            || dimensions[1] != shape[1] as i64
            || dimensions[2] <= 0
        {
            return Err("Invalid embedding shape".into());
        }
        let width = dimensions[2] as usize;
        // E5 uses masked mean pooling. The L2 normalization cancels the token count.
        let mut result = Vec::new();
        for (encoding, row) in encodings.iter().zip(values.chunks_exact(shape[1] * width)) {
            let mut vector = vec![0_f32; width];
            for (token, mask) in row.chunks_exact(width).zip(encoding.get_attention_mask()) {
                if *mask != 0 {
                    for (sum, x) in vector.iter_mut().zip(token) {
                        *sum += x;
                    }
                }
            }
            let norm = vector.iter().map(|x| x * x).sum::<f32>().sqrt();
            if !norm.is_finite() || norm == 0.0 {
                return Err("Invalid embedding".into());
            }
            for x in &mut vector {
                *x /= norm;
            }
            result.push(vector);
        }
        Ok(result)
    }
}

fn main() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let runtime = args.next().ok_or("Missing runtime")?;
    let directory = args.next().ok_or("Missing directory")?;
    ort::init_from(runtime.to_str().ok_or("Invalid path")?).commit()?;
    if args.next().as_deref() == Some(std::ffi::OsStr::new("ocr")) {
        return ocr::serve(Path::new(&directory));
    }
    let mut embedding = Model::open(Path::new(&directory), "e5")?;
    let mut reranker = Model::open(Path::new(&directory), "rerank")?;
    let stdout = io::stdout();
    let mut output = stdout.lock();
    for line in io::stdin().lock().lines() {
        let data = match serde_json::from_str(&line?)? {
            Request::Embed { texts } => embedding.run(texts, None)?,
            Request::Rank { query, texts } => reranker.run(texts, Some(&query))?,
        };
        serde_json::to_writer(&mut output, &data)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}
