//! Cancellable file transfers. Dropping the async request interrupts even stalled reads.
use std::{
    collections::HashMap,
    fs::File,
    io::Write,
    path::Path,
    sync::{Mutex, OnceLock},
    time::Duration,
};
use tokio::sync::watch;

static TRANSFERS: OnceLock<Mutex<HashMap<String, watch::Sender<bool>>>> = OnceLock::new();
static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
static CLIENT: OnceLock<Mutex<Option<(String, reqwest::Client)>>> = OnceLock::new();

fn http_client() -> Result<reqwest::Client, String> {
    let config = crate::proxy::download_config()?;
    let key = serde_json::to_string(&config).map_err(|e| e.to_string())?;
    let mut cached = CLIENT
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?;
    if let Some((previous, client)) = cached.as_ref() {
        if previous == &key {
            return Ok(client.clone());
        }
    }
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .no_proxy()
        .user_agent(
            config
                .default_user_agent
                .as_deref()
                .unwrap_or("Mozilla/5.0"),
        );
    if let Some(proxy) = config
        .upstream_proxy
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        builder = builder.proxy(reqwest::Proxy::all(proxy).map_err(|e| e.to_string())?);
    }
    let client = builder.build().map_err(|e| e.to_string())?;
    *cached = Some((key, client.clone()));
    Ok(client)
}

pub fn prepare(id: String) -> Result<(), String> {
    let mut transfers = TRANSFERS
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?;
    if transfers.contains_key(&id) {
        return Err("下载任务已存在".into());
    }
    transfers.insert(id, watch::channel(false).0);
    Ok(())
}

pub fn cancel(id: &str) {
    if let Ok(mut transfers) = TRANSFERS.get_or_init(Default::default).lock() {
        if let Some(sender) = transfers.remove(id) {
            sender.send_replace(true);
        }
    }
}

pub fn run(url: &str, destination: &str, id: &str) -> Result<u64, String> {
    let mut cancelled = TRANSFERS
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?
        .get(id)
        .ok_or("下载已取消")?
        .subscribe();
    let runtime = RUNTIME.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("download runtime")
    });
    // JS owns a unique staging path; no partially written file may survive a failed transfer.
    let result = runtime.block_on(async {
        if *cancelled.borrow() {
            return Err("下载已取消".into());
        }
        let transfer = async {
            let client = http_client()?;
            let mut response = client
                .get(url)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .error_for_status()
                .map_err(|e| e.to_string())?;
            if let Some(parent) = Path::new(destination).parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut file = File::create(destination).map_err(|e| e.to_string())?;
            let mut bytes = 0;
            while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
                file.write_all(&chunk).map_err(|e| e.to_string())?;
                bytes += chunk.len() as u64;
            }
            file.flush().map_err(|e| e.to_string())?;
            Ok(bytes)
        };
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|value| *value) => Err("下载已取消".into()),
            result = transfer => result,
        }
    });
    cancel(id);
    if result.is_err() {
        let _ = std::fs::remove_file(destination);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read},
        net::TcpListener,
        sync::mpsc,
        thread,
        time::{Instant, SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn cancellation_before_start_never_creates_a_file() {
        let id = format!("before-{}", std::process::id());
        prepare(id.clone()).unwrap();
        cancel(&id);
        let path = std::env::temp_dir().join(format!("xtv-{id}.part"));
        assert!(run("http://127.0.0.1:1/unused", path.to_str().unwrap(), &id).is_err());
        assert!(!path.exists());
    }

    #[test]
    fn cancellation_interrupts_a_stalled_response_and_removes_partial_data() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/video.mp4", listener.local_addr().unwrap());
        let (ready_tx, ready_rx) = mpsc::channel();
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
            }
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\nConnection: close\r\n\r\npartial").unwrap();
            socket.flush().unwrap();
            ready_tx.send(()).unwrap();
            // No more body bytes are sent. Cancellation must not wait for a read timeout.
            let _ = socket.read(&mut [0u8; 1]);
        });
        let id = format!(
            "stalled-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let destination = std::env::temp_dir().join(format!("xtv-{id}.part"));
        let destination_thread = destination.clone();
        prepare(id.clone()).unwrap();
        let worker_id = id.clone();
        let (done_tx, done_rx) = mpsc::channel();
        let worker = thread::spawn(move || {
            done_tx
                .send(run(&url, destination_thread.to_str().unwrap(), &worker_id))
                .unwrap()
        });
        ready_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        let start = Instant::now();
        cancel(&id);
        assert!(
            done_rx
                .recv_timeout(Duration::from_secs(2))
                .unwrap()
                .unwrap_err()
                .contains("取消")
        );
        assert!(start.elapsed() < Duration::from_secs(2));
        assert!(!destination.exists());
        worker.join().unwrap();
        server.join().unwrap();
    }
}
