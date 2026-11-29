use finance_core::jobs::*;
use finance_shared::ids::{CompanyId, CompanyScope, TenantId};
use sqlx::postgres::PgPoolOptions;
use std::time::Duration;
use uuid::Uuid;
fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}
fn scope(t: u128, c: u128) -> CompanyScope {
    CompanyScope {
        tenant: TenantId::try_from(id(t)).unwrap(),
        company: CompanyId::try_from(id(c)).unwrap(),
    }
}
#[tokio::test]
#[ignore = "requires disposable PostgreSQL; scripts/test_prototype_foundation.sh"]
async fn durable_jobs_real_database() {
    let url =
        std::env::var("FINANCE_JOB_TEST_DATABASE_URL").expect("synthetic worker database URL");
    let pool = PgPoolOptions::new()
        .max_connections(3)
        .after_connect(|c, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_job_worker")
                    .execute(c)
                    .await?;
                Ok(())
            })
        })
        .connect(&url)
        .await
        .unwrap();
    let s = scope(1, 10);
    assert!(matches!(
        dispatch(&pool, scope(1, 11), 10).await,
        Err(JobError::Forbidden)
    ));
    assert!(matches!(
        dispatch(&pool, scope(2, 20), 10).await,
        Err(JobError::Forbidden)
    ));
    assert!(matches!(
        dispatch(&pool, s, 0).await,
        Err(JobError::InvalidInput)
    ));
    assert!(matches!(
        dispatch_event(&pool, s, "bad-event", 10).await,
        Err(JobError::InvalidInput)
    ));
    assert_eq!(
        dispatch_event(&pool, s, "EXPORT_REQUESTED", 100)
            .await
            .unwrap(),
        0
    );
    assert!(
        claim_event(&pool, s, id(4999), 30, "EXPORT_REQUESTED")
            .await
            .unwrap()
            .is_none()
    );
    let (a, b) = tokio::join!(dispatch(&pool, s, 100), dispatch(&pool, s, 100));
    assert_eq!(a.unwrap() + b.unwrap(), 2);
    assert_eq!(dispatch(&pool, s, 100).await.unwrap(), 0);
    let (a, b) = tokio::join!(claim(&pool, s, id(5001), 1), claim(&pool, s, id(5002), 30));
    let first = a.unwrap().unwrap();
    let second = b.unwrap().unwrap();
    assert_ne!(first.job_id, second.job_id);
    assert_eq!(first.fence, 1);
    assert_eq!(second.fence, 1);
    assert!(claim(&pool, s, id(5003), 30).await.unwrap().is_none());
    heartbeat(&pool, second, 30).await.unwrap();
    complete(&pool, second).await.unwrap();
    assert!(matches!(
        complete(&pool, second).await,
        Err(JobError::StaleLease)
    ));
    // Disconnect the original worker completely; no in-memory pool or
    // transaction may be required for recovery.
    pool.close().await;
    let pool = PgPoolOptions::new()
        .max_connections(3)
        .after_connect(|c, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_job_worker")
                    .execute(c)
                    .await?;
                Ok(())
            })
        })
        .connect(&url)
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert!(matches!(
        heartbeat(&pool, first, 30).await,
        Err(JobError::StaleLease)
    ));
    let recovered = claim(&pool, s, id(5003), 30).await.unwrap().unwrap();
    assert_eq!(recovered.job_id, first.job_id);
    assert_eq!(recovered.fence, 2);
    assert_eq!(recovered.worker_id(), id(5003));
    assert!(matches!(
        complete(&pool, first).await,
        Err(JobError::StaleLease)
    ));
    assert!(matches!(
        fail(&pool, first, Failure::Permanent).await,
        Err(JobError::StaleLease)
    ));
    assert_eq!(
        fail(&pool, recovered, Failure::Transient).await.unwrap(),
        FailureResult::Retry
    );
    assert!(claim(&pool, s, id(5004), 30).await.unwrap().is_none());
    tokio::time::sleep(Duration::from_millis(2200)).await;
    let third = claim(&pool, s, id(5004), 30).await.unwrap().unwrap();
    assert_eq!(third.fence, 3);
    assert_eq!(
        fail(&pool, third, Failure::Transient).await.unwrap(),
        FailureResult::Dead
    );
    assert!(claim(&pool, s, id(5005), 30).await.unwrap().is_none());
    let unscoped: i64 = sqlx::query_scalar("SELECT count(*) FROM finance.job")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(unscoped, 0);
    assert!(
        sqlx::query("DELETE FROM finance.inbox")
            .execute(&pool)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE finance.outbox SET event_type='ORG_UNIT_CREATED'")
            .execute(&pool)
            .await
            .is_err()
    );
    pool.close().await;
}

const CRASH_EVENT: &str = "DOSSIER_CREATED";

async fn crash_test_pool() -> sqlx::PgPool {
    PgPoolOptions::new()
        .max_connections(2)
        .after_connect(|c, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_job_worker")
                    .execute(c)
                    .await?;
                Ok(())
            })
        })
        .connect(&std::env::var("FINANCE_JOB_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "child process only; invoked by worker_process_crash_recovery"]
async fn wave5_child_claim() {
    let marker = std::env::var("FINANCE_W5_CRASH_MARKER").unwrap();
    let pool = crash_test_pool().await;
    let lease = claim_event(&pool, scope(1, 33), id(5101), 2, CRASH_EVENT)
        .await
        .unwrap()
        .unwrap();
    std::fs::write(marker, format!("{}:{}", lease.job_id, lease.fence)).unwrap();
    // Parent kills the process after durable claim, before completion.
    std::future::pending::<()>().await;
}

#[tokio::test]
#[ignore = "requires isolated PostgreSQL and synthetic crash outbox fixture"]
async fn worker_process_crash_recovery() {
    struct ChildGuard(std::process::Child, std::path::PathBuf);
    impl Drop for ChildGuard {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
            let _ = std::fs::remove_dir_all(&self.1);
        }
    }

    let pool = crash_test_pool().await;
    let s = scope(1, 33);
    assert_eq!(dispatch_event(&pool, s, CRASH_EVENT, 10).await.unwrap(), 1);
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("finance-w5-crash-{nonce}"));
    std::fs::create_dir(&root).unwrap();
    let marker = root.join("claimed");
    let mut child = ChildGuard(
        std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--ignored", "--exact", "wave5_child_claim"])
            .env("FINANCE_W5_CRASH_MARKER", &marker)
            .spawn()
            .unwrap(),
        root,
    );
    let started = std::time::Instant::now();
    let claimed = loop {
        if let Ok(text) = std::fs::read_to_string(&marker) {
            if let Some((job, fence)) = text.split_once(':') {
                if let (Ok(job), Ok(fence)) = (Uuid::parse_str(job), fence.parse::<i64>()) {
                    break (job, fence);
                }
            }
        }
        assert!(
            started.elapsed() < Duration::from_secs(15),
            "child claim timed out"
        );
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "child exited before claim"
        );
        tokio::time::sleep(Duration::from_millis(25)).await;
    };
    assert_eq!(claimed.1, 1);
    child.0.kill().unwrap();
    assert!(!child.0.wait().unwrap().success());
    let recovered = loop {
        if let Some(lease) = claim_event(&pool, s, id(5102), 30, CRASH_EVENT)
            .await
            .unwrap()
        {
            break lease;
        }
        assert!(
            started.elapsed() < Duration::from_secs(20),
            "recovery timed out"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    };
    assert_eq!(recovered.job_id, claimed.0);
    assert_eq!(recovered.fence, 2);
    complete(&pool, recovered).await.unwrap();
    assert!(
        claim_event(&pool, s, id(5103), 30, CRASH_EVENT)
            .await
            .unwrap()
            .is_none()
    );
    pool.close().await;
}
