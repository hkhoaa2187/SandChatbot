/**
 * Per-thread Debounce + In-Flight Lock + Outbound Quote Context Mapper
 * Ensures rapid-fire customer messages are grouped (4-5s debounce) without
 * dropping or racing messages that arrive while the bot is still responding.
 */

export function createThreadBatchQueue({ debounceMs = 4500, drainDelayMs = 600, onProcessBatch } = {}) {
  if (typeof onProcessBatch !== 'function') {
    throw new Error('onProcessBatch function is required');
  }

  const queues = new Map();
  const timers = new Map();
  const processing = new Map();
  const waiters = new Map();

  function clearTimer(tid) {
    const t = timers.get(tid);
    if (t) {
      clearTimeout(t);
      timers.delete(tid);
    }
  }

  function resolveWaiters(tid) {
    const list = waiters.get(tid);
    if (list && list.length) {
      waiters.delete(tid);
      for (const resolve of list) resolve();
    }
  }

  function scheduleDrain(tid, delayMs) {
    clearTimer(tid);
    const ms = Math.max(0, Number(delayMs) || 0);
    const timer = setTimeout(() => {
      timers.delete(tid);
      drain(tid).catch((err) => {
        console.error(`[BatchQueue] drain error (${tid}):`, err?.message || err);
      });
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    timers.set(tid, timer);
  }

  async function drain(tid) {
    const key = String(tid || '').trim();
    if (!key) return null;
    if (processing.get(key)) return null;

    const batch = queues.get(key);
    if (!batch || batch.length === 0) {
      resolveWaiters(key);
      return null;
    }

    queues.delete(key);
    clearTimer(key);
    processing.set(key, true);

    let result = null;
    try {
      result = await onProcessBatch(key, batch);
    } finally {
      processing.set(key, false);
      const remaining = queues.get(key);
      if (remaining && remaining.length > 0) {
        scheduleDrain(key, Math.min(debounceMs, drainDelayMs));
      } else {
        resolveWaiters(key);
      }
    }
    return result;
  }

  function enqueue(threadId, item, opts = {}) {
    const key = String(threadId || '').trim();
    if (!key) throw new Error('threadId is required');
    const list = queues.get(key) || [];
    list.push({ ...item, enqueuedAt: Date.now() });
    queues.set(key, list);

    const isProcessing = Boolean(processing.get(key));
    if (!isProcessing) {
      const waitMs = opts.debounceMs !== undefined ? Number(opts.debounceMs) : debounceMs;
      scheduleDrain(key, waitMs);
    }
    return {
      queued: true,
      threadId: key,
      inFlight: isProcessing,
      pendingCount: list.length
    };
  }

  async function flushNow(threadId) {
    const key = String(threadId || '').trim();
    if (!key) return null;
    clearTimer(key);
    if (processing.get(key)) {
      await waitForIdle(key);
      return null;
    }
    return drain(key);
  }

  function waitForIdle(threadId, timeoutMs = 15000) {
    const key = String(threadId || '').trim();
    if (!key) return Promise.resolve();
    const hasWork = Boolean(processing.get(key)) || Boolean(timers.get(key)) || (queues.get(key)?.length > 0);
    if (!hasWork) return Promise.resolve();

    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(), timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      const list = waiters.get(key) || [];
      list.push(() => {
        clearTimeout(timer);
        resolve();
      });
      waiters.set(key, list);
    });
  }

  function getState(threadId) {
    const key = String(threadId || '').trim();
    return {
      pendingCount: queues.get(key)?.length || 0,
      isProcessing: Boolean(processing.get(key)),
      hasTimer: timers.has(key)
    };
  }

  return { enqueue, drain, flushNow, waitForIdle, getState };
}

export function createQuoteContextMap(maxSize = 500) {
  const map = new Map();

  function remember(messageId, productInfo) {
    const mid = String(messageId || '').trim();
    if (!mid || !productInfo) return;
    if (map.has(mid)) map.delete(mid);
    map.set(mid, {
      sku: String(productInfo.sku || ''),
      sn: String(productInfo.sn || productInfo.n || ''),
      full_url: String(productInfo.full_url || ''),
      gp: String(productInfo.gp || ''),
      ts: Date.now()
    });
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
  }

  function lookup(messageId) {
    const mid = String(messageId || '').trim();
    return mid ? (map.get(mid) || null) : null;
  }

  return { remember, lookup };
}
