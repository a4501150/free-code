---
name: rust-anti-slop
description: Prevent Rust slop in concurrent and performance-sensitive code. Prefer channel-based communication, clear ownership, and safer defaults. Use when writing or reviewing Rust code.
---

# Rust Anti-Slop

## Core Principles

- **Ownership is clear: whoever allocates frees**
  Don't sprinkle `.clone()` to quiet the borrow checker. Require ownership explicitly where it is needed; take `&str` / `&[T]` when a function only reads.

- **Prefer message passing over shared state**
  Use channels for cross-task communication. Reserve `RwLock` / `Arc` for data that several tasks read concurrently and that changes rarely.

## Rules

1. **No `Arc` + clone as the default sharing mechanism**
   Pass messages instead. `Arc<Mutex<...>>` shared across tasks is a smell — move the state into one owning task and expose operations over a channel. Any `Arc` needs a stated reason in a comment, and clones are written `Arc::clone(&x)`.

2. **No mindless `unwrap` / `expect`**
   Forbidden on hot paths and in library code. Allowed only where failure is impossible by construction (startup invariants, validated config, `main`), with a comment stating why it cannot fail.

3. **Many readers, one writer**
   Read-heavy state uses `RwLock` or atomics; writes belong to one task that notifies others over a channel. Give atomics the weakest ordering that is correct (`Relaxed` for counters, `Acquire`/`Release` for handoffs) — never default to `SeqCst`.

4. **Locks and channels**
   - Default to `std::sync::Mutex` (poisoning surfaces bugs early, which suits AI-written code). Never hold a guard across `.await`; in async code use `tokio::sync::Mutex` only when a lock must genuinely span await points, otherwise restructure.
   - Consider `parking_lot` only for a confirmed bottleneck on simple data.
   - Prefer **bounded** channels with backpressure; an unbounded queue as the default is a memory leak waiting to happen.
   - Don't add a lock on a hot path; prefer a channel.

## Tooling

Put these in `Cargo.toml` so the whole workspace gets them:

```toml
[lints.clippy]
clone_on_copy = "warn"
clone_on_ref_ptr = "warn"
redundant_clone = "warn"
needless_pass_by_value = "warn"
await_holding_lock = "warn"
```

`clone_on_copy` and `await_holding_lock` are on by default; the other three are allow-by-default (pedantic/nursery), so listing them is what enables them. For rule 2, enable `unwrap_used` / `expect_used` (restriction lints, allow-by-default) on hot modules, or ban them via `clippy.toml` `disallowed-methods`, and allow with a comment at the few justified call sites.
