//! Explicit offline corpus IO; no provider invocation or network egress
//! other than the configured scoped PostgreSQL connection.
use serde::Serialize;
use serde_json::Value;
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{env, process::ExitCode};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

const MAX_BATCH_BYTES: u64 = 4_194_304;

#[derive(Serialize, sqlx::FromRow)]
struct Pending {
    policy_id: Uuid,
    policy_version: i64,
    clause_id: Uuid,
    ordinal: i32,
    excerpt: String,
    excerpt_sha256: String,
    source_sha256: String,
    source_page: i32,
    dimensions: i32,
}

#[derive(Serialize, sqlx::FromRow)]
struct Imported {
    chunk_id: Uuid,
    policy_id: Uuid,
    clause_id: Uuid,
    ordinal: i32,
}

struct Config {
    database_url: String,
    tenant: Uuid,
    company: Uuid,
    model: String,
}

impl Config {
    fn from_env() -> Result<Self, &'static str> {
        if env::var("FINANCE_KNOWLEDGE_OFFLINE_IO").as_deref() != Ok("1") {
            return Err("offline semantic IO is disabled");
        }
        let database_url =
            env::var("FINANCE_WORKER_DATABASE_URL").map_err(|_| "worker database missing")?;
        if database_url.is_empty() || database_url.len() > 8192 {
            return Err("invalid database configuration");
        }
        let model =
            env::var("FINANCE_KNOWLEDGE_EMBED_MODEL_SHA256").map_err(|_| "model digest missing")?;
        if model.len() != 64
            || !model
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err("invalid model digest");
        }
        Ok(Self {
            database_url,
            tenant: super::parse_uuid("FINANCE_WORKER_TENANT_ID")?,
            company: super::parse_uuid("FINANCE_WORKER_COMPANY_ID")?,
            model,
        })
    }
}

async fn connect(config: &Config) -> Result<PgPool, &'static str> {
    PgPoolOptions::new()
        .max_connections(1)
        .after_connect(|connection, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_job_worker")
                    .execute(connection)
                    .await?;
                Ok(())
            })
        })
        .connect(&config.database_url)
        .await
        .map_err(|_| "worker database unavailable")
}

async fn execute(mode: &str) -> Result<(), &'static str> {
    let config = Config::from_env()?;
    let input = if mode == "--semantic-import" {
        let mut bytes = Vec::new();
        tokio::io::stdin()
            .take(MAX_BATCH_BYTES + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| "batch input unavailable")?;
        if bytes.len() as u64 > MAX_BATCH_BYTES {
            return Err("batch input too large");
        }
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid JSON batch")?;
        if value
            .as_array()
            .is_none_or(|a| a.is_empty() || a.len() > 50)
        {
            return Err("invalid batch size");
        }
        Some(value)
    } else {
        None
    };
    let pool = connect(&config).await?;
    let mut tx = pool
        .begin()
        .await
        .map_err(|_| "worker transaction unavailable")?;
    sqlx::query(
        "SELECT set_config('finance.tenant_id',$1,true),set_config('finance.company_id',$2,true)",
    )
    .bind(config.tenant.to_string())
    .bind(config.company.to_string())
    .execute(&mut *tx)
    .await
    .map_err(|_| "worker scope unavailable")?;
    let allowed: bool = sqlx::query_scalar("SELECT finance.worker_scope_allowed($1,$2)")
        .bind(config.tenant)
        .bind(config.company)
        .fetch_one(&mut *tx)
        .await
        .map_err(|_| "worker scope unavailable")?;
    if !allowed {
        return Err("worker scope denied");
    }
    let output = if let Some(items) = input {
        let rows = sqlx::query_as::<_, Imported>(
            "SELECT * FROM finance.import_semantic_batch($1,$2,decode($3,'hex'),$4)",
        )
        .bind(config.tenant)
        .bind(config.company)
        .bind(&config.model)
        .bind(items)
        .fetch_all(&mut *tx)
        .await
        .map_err(|_| "embedding batch rejected")?;
        serde_json::to_vec(&rows).map_err(|_| "receipt encoding failed")?
    } else {
        let rows = sqlx::query_as::<_, Pending>(
            "SELECT * FROM finance.pending_semantic_chunks($1,$2,decode($3,'hex'),NULL,20)",
        )
        .bind(config.tenant)
        .bind(config.company)
        .bind(&config.model)
        .fetch_all(&mut *tx)
        .await
        .map_err(|_| "approved corpus unavailable")?;
        serde_json::to_vec(&rows).map_err(|_| "corpus encoding failed")?
    };
    tx.commit().await.map_err(|_| "worker transaction failed")?;
    let mut stdout = tokio::io::stdout();
    stdout
        .write_all(&output)
        .await
        .map_err(|_| "output unavailable")?;
    stdout
        .write_all(b"\n")
        .await
        .map_err(|_| "output unavailable")?;
    stdout.flush().await.map_err(|_| "output unavailable")?;
    pool.close().await;
    Ok(())
}

pub(super) async fn run(mode: &str) -> ExitCode {
    match execute(mode).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            // Never print source content, connection strings, vectors or SQL errors.
            eprintln!("semantic offline IO: {message}");
            ExitCode::from(65)
        }
    }
}
