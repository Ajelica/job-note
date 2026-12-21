// 예제 탭은 브라우저 저장소에 접근하지 않는다.
export const demo = typeof location !== "undefined" && new URLSearchParams(location.search).has("example");
const channels = new Map();

export function storageChannel(key, label) {
  let raw = null, timer, damaged = false, version;
  const state = { key, label, dirty: false, error: "", blocked: false };
  channels.set(key, state);

  function showError(message, blocked = false) {
    state.error = message;
    state.blocked = blocked;
    notify();
  }

  function read(decode, fallback) {
    if (demo) return fallback();
    try {
      raw = null;
      damaged = false;
      raw = localStorage.getItem(key);
      const parsed = raw === null ? null : JSON.parse(raw);
      const next = raw === null ? fallback() : decode(parsed);
      version = parsed?.v;
      state.blocked = false;
      state.error = "";
      return next;
    } catch {
      damaged = raw !== null;
      showError("저장본을 읽을 수 없습니다. 원본을 보존했습니다.", true);
      return fallback();
    }
  }

  function schedule(write) {
    if (demo) return;
    state.dirty = true;
    clearTimeout(timer);
    timer = setTimeout(write, 150);
  }

  function prepare(value, restoring) {
    if (state.blocked && !(restoring && damaged)) throw new Error(state.error);
    if (localStorage.getItem(key) !== raw) {
      showError("다른 탭에서 변경됐습니다. 입력 내용을 백업한 후 다시 열어 주세요.", true);
      throw new Error(state.error);
    }
    // 첫 변환 때만 별도 키에 구형 원문을 보관한다. 공간이 부족하면 원본 쓰기도 중단된다.
    if (!damaged && raw && value.v === 2 && version === 1) {
      const backup = key + ".before-v2";
      if (localStorage.getItem(backup) === null) localStorage.setItem(backup, raw);
    }
    if (damaged) {
      const prefix = key + ".damaged.";
      try {
        const old = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(prefix)) old.push(k);
        }
        old.sort();
        while (old.length > 1) localStorage.removeItem(old.shift());
        localStorage.setItem(prefix + Date.now(), raw);
      } catch { /* 손상본 백업 공간 부족이 정상 백업 복원을 막지 않도록 무시 */ }
    }
    return { key, before: raw, after: JSON.stringify(value), finish(next) {
      clearTimeout(timer);
      raw = next;
      version = value.v;
      damaged = false;
      state.blocked = false;
      state.dirty = false;
      state.error = "";
    } };
  }

  return { key, read, schedule, prepare, showError,
    isDirty: () => state.dirty, blocked: () => state.blocked, original: () => raw,
    save(value) {
      if (demo) return true;
      state.dirty = true;
      return writeBatch([[this, value]]);
    },
  };
}

// 백업은 선택한 두 저장소를 모두 준비한 뒤 쓴다. 두 번째 쓰기가 실패하면 첫 쓰기도 되돌린다.
export function writeBatch(entries, restoring = false) {
  if (demo) return true;
  const written = [];
  const hadError = storageIssues().length;
  let channel;
  try {
    const changes = entries.map(([store, value]) => {
      channel = store;
      return store.prepare(value, restoring);
    });
    for (const change of changes) {
      channel = entries[written.length][0];
      localStorage.setItem(change.key, change.after);
      written.push(change);
    }
    for (const change of written) change.finish(change.after);
    if (hadError) notify();
    return true;
  } catch {
    for (const change of written.reverse()) {
      try {
        if (change.before === null) localStorage.removeItem(change.key);
        else localStorage.setItem(change.key, change.before);
      } catch {
        entries.find(([s]) => s.key === change.key)[0].showError("저장본을 확인해 주세요.", true);
      }
    }
    if (channel?.isDirty() && !channel.blocked()) channel.showError("저장하지 못했습니다.");
    return false;
  }
}

export const storageIssues = () => [...channels.values()].filter(s => s.error);
function notify() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("jobkit-storage"));
}
