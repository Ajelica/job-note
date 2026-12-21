import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { appTest, exampleData, raw, saved, seed, group } from "./browser.mjs";

appTest("손상된 원본 다운로드와 정상 백업 복원", async ({ page, open, reload, click, state }) => {
  await open();
  const broken = "{복구할 기록";
  await page.evaluate(text => localStorage.setItem("jobkit.data.v1", text), broken);
  await reload("home");
  await page.locator("#notice-slot [role=alert]").waitFor();
  assert.equal((await state()).jds.length, 0);
  await page.fill("#home-notes", "새 입력");
  assert.equal(await page.evaluate(async () => (await import("/src/store.js")).saveNow()), false);
  assert.equal((await raw(page))[0], broken);
  const download = page.waitForEvent("download");
  await click("[data-act=save-original]");
  assert.equal(await readFile(await (await download).path(), "utf8"), broken);
  const restored = await page.evaluate(async () => {
    const m = await import("/src/store.js");
    const backup = m.makeBackup();
    backup.data.notes = "복원한 메모";
    const ok = m.restoreBackup(backup).ok;
    const key = Object.keys(localStorage).find(k => k.startsWith(m.DATA_KEY + ".damaged."));
    return [ok, m.S.notes, localStorage.getItem(key)];
  });
  assert.deepEqual(restored, [true, "복원한 메모", broken]);
});

appTest("저장 실패 후 입력 유지와 다시 저장", async ({ page, open, click, reload }) => {
  await open();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function () {
      Storage.prototype.setItem = write;
      throw new DOMException("저장 공간 부족", "QuotaExceededError");
    };
  });
  await page.fill("#home-notes", "임시 메모");
  await page.locator("[data-act=retry-save]").waitFor();
  assert.equal(await page.inputValue("#home-notes"), "임시 메모");
  assert.equal((await raw(page))[0], null);
  await click("[data-act=retry-save]");
  await saved(page);
  await reload("home");
  assert.equal(await page.inputValue("#home-notes"), "임시 메모");
});

appTest("잘못된 버전과 필수 항목 누락, 두 번째 쓰기 실패 시 전체 보존", async ({ page, open }) => {
  await open();
  const result = await page.evaluate(async () => {
    const m = await import("/src/store.js"), me = await import("/src/me.js");
    m.S.notes = "원래 메모";
    me.ME.fields.name.value = "원래 이름";
    m.saveNow();
    me.saveMeNow();
    const snapshot = () => JSON.stringify([m.S, me.ME, localStorage.getItem(m.DATA_KEY), localStorage.getItem(me.ME_KEY)]);
    const before = snapshot();
    const backup = m.makeBackup();
    backup.data.notes = "변경";
    backup.me.fields.name.value = "변경";
    const both = { data: true, me: true };
    const rejected = [
      { ...backup, v: 77 }, { ...backup, kind: "unknown" }, { ...backup, v: 1 },
      { ...backup, data: { ...backup.data, resume: {} } },
      { ...backup, data: { ...backup.data, groups: [] } },
      { ...backup, me: { ...backup.me, fields: {} } },
    ].map(input => m.restoreBackup(input, both).ok);
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === me.ME_KEY) throw new DOMException("저장 실패", "QuotaExceededError");
      return setItem.call(this, key, value);
    };
    try { rejected.push(m.restoreBackup(backup, both).ok); }
    finally { Storage.prototype.setItem = setItem; }
    return { rejected, unchanged: before === snapshot() };
  });
  assert.deepEqual(result, { rejected: Array(7).fill(false), unchanged: true });
});

appTest("백업 파일에서 작업 자료와 내 정보를 따로 복원", async ({ page, open, click, redraw }) => {
  await open();
  const backup = await page.evaluate(async () => (await import("/src/store.js")).makeBackup());
  backup.data.notes = "복원 메모";
  backup.me.fields.name.value = "복원 이름";
  const upload = async () => {
    await click("#btn-backup");
    await page.setInputFiles("[data-file]", {
      name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
    });
    await page.locator("[data-restore]").waitFor();
  };
  await upload();
  assert.equal(await page.isChecked("[data-me]"), false);
  await redraw(() => click("[data-restore]"));
  assert.equal(await page.inputValue("#home-notes"), "복원 메모");
  assert.equal((await raw(page))[1], null);
  backup.data.notes = "덮어쓰면 안 됨";
  await upload();
  await page.uncheck("[data-data]");
  assert.equal(await page.isDisabled("[data-restore]"), true);
  await page.check("[data-me]");
  await redraw(() => click("[data-restore]"));
  assert.equal(await page.textContent("#me-chip-text"), "복원 이름");
  assert.equal(await page.inputValue("#home-notes"), "복원 메모");
});

appTest("예제 공고만 정리하고 새로고침해도 작성한 글과 잠금 설정 유지", async ({ page, open, click, redraw, reload, state }) => {
  await open();
  const data = await exampleData(page);
  data.cover[0].text = "직접 쓴 지원 동기";
  data.applications[0].memo = "직접 쓴 지원 메모";
  data.notes = "전체 메모";
  await page.evaluate(async () => {
    const me = await import("/src/me.js");
    me.ME.locked = true;
    me.ME.fields.name.value = "기존 이름";
    me.saveMeNow();
  });
  await seed(page, data);
  const before = await raw(page);
  const pickJob = async () => {
    await click("#btn-reset-sample");
    const job = page.locator('[data-example][value="jds/jd1"]');
    await job.waitFor();
    assert.equal(await page.locator("[data-example]:checked").count(), 0);
    assert.equal(await page.locator('[data-example][value="unfiled/cover/' + data.cover[0].id + '"]').count(), 0);
    await job.check();
  };
  await pickJob();
  await click(".modal-actions [data-close]");
  assert.deepEqual(await raw(page), before);
  assert.equal((await state()).jds.length, 1);
  await pickJob();
  await redraw(() => click("[data-remove]"));
  await saved(page);
  await reload("home");
  const current = await state();
  assert.equal(current.jds.length, 0);
  assert.equal(current.applications[0].jdId, "");
  assert.equal(current.applications[0].memo, data.applications[0].memo);
  assert.equal(current.notes, data.notes);
  assert.deepEqual(current.experiences.map(x => x.summary), data.experiences.map(x => x.summary));
  assert.equal(group(current, "unfiled").cover[0].text, data.cover[0].text);
  assert.equal((await raw(page))[1], before[1]);
});

appTest("예제 삭제를 되돌려도 나중에 쓴 메모 유지", async ({ page, open, state, click, redraw }) => {
  await open();
  await seed(page, await exampleData(page));
  await click("#btn-reset-sample");
  await page.check('[data-example][value="jds/jd1"]');
  await redraw(() => click("[data-remove]"));
  await page.fill("#home-notes", "나중에 쓴 글");
  await redraw(() => click("#foot-note [data-act=undo]"));
  assert.equal((await state()).jds.length, 1);
  assert.equal(await page.inputValue("#home-notes"), "나중에 쓴 글");
});

appTest("예제 탭은 개인 자료를 읽거나 쓰지 않음", async ({ page, open, click }) => {
  await open();
  await page.evaluate(async () => {
    const m = await import("/src/store.js"), me = await import("/src/me.js");
    m.S.notes = "개인 메모";
    me.ME.fields.name.value = "내 이름";
    me.ME.locked = true;
    m.saveNow();
    me.saveMeNow();
  });
  const before = await raw(page);
  await click("#btn-reset-sample");
  const tab = page.context().waitForEvent("page");
  await click('a[href*="example=1"]');
  const example = await tab;
  await example.locator("#home-notes").waitFor();
  assert.equal(await example.inputValue("#home-notes"), "");
  assert.equal(await example.textContent("#me-chip-text"), "내 정보");
  await example.fill("#home-notes", "예제에서 쓴 글");
  await example.evaluate(async () => {
    const m = await import("/src/store.js"), me = await import("/src/me.js");
    m.saveNow();
    me.saveMeNow();
  });
  await example.close();
  assert.deepEqual(await raw(page), before);
});

appTest("저장 직전에 다른 탭에서 수정한 기록을 발견하면 두 원문 모두 유지", async ({ open, page }) => {
  await open();
  const result = await page.evaluate(async () => {
    const m = await import("/src/store.js");
    const newer = m.blankData();
    newer.notes = "다른 탭의 메모";
    m.S.notes = "이 탭의 메모";
    m.saveData();
    localStorage.setItem(m.DATA_KEY, JSON.stringify(newer));
    const ok = m.saveNow();
    return [ok, m.dataStore.blocked(), m.makeBackup().data.notes, JSON.parse(localStorage.getItem(m.DATA_KEY)).notes];
  });
  assert.deepEqual(result, [false, true, "이 탭의 메모", "다른 탭의 메모"]);
});

appTest("내 정보를 제외한 백업은 이름·연락처와 내 정보 이력을 담지 않음", async ({ open, page, click }) => {
  await open("resume");
  await page.fill("#me-name", "제외할 이름");
  await page.fill("#me-phone", "010-1234-5678");
  await click("#btn-backup");
  await page.uncheck("[data-inc-me]");
  const download = page.waitForEvent("download");
  await click("[data-dl]");
  const content = await readFile(await (await download).path(), "utf8");
  assert.equal(JSON.parse(content).me, null);
  assert.doesNotMatch(content, /제외할 이름|010-1234-5678/);
});

appTest("백업 복원은 javascript: companyInfo URL과 손상된 readiness/history를 거부", async ({ open, page }) => {
  await open();
  const res = await page.evaluate(async () => {
    const m = await import("/src/store.js"), me = await import("/src/me.js");
    const jd = {
      id: "jd-sec", key: "manual:sec", company: "네이버", title: "백엔드",
      deadline: { iso: "", text: "", kind: "", asOf: "", uncertain: false },
      career: { text: "", kind: "" }, education: { text: "", minLevel: "" },
      requirements: [], keywords: [], duties: [], locations: [], process: [],
    };
    m.commit("공고 추가", () => { m.S.jds.push(jd); m.chooseJob(jd.id); });
    m.saveNow();
    me.saveMeNow();
    const before = JSON.stringify([m.S, me.ME]);

    const badUrl = m.makeBackup();
    badUrl.data.jds[0].companyInfo = {
      summary: "요약", asOf: "2026-09-18",
      facts: [{ kind: "사업", text: "악성 링크", url: "javascript:alert(1)" }],
    };
    const badReadiness = m.makeBackup();
    badReadiness.data.jds[0].readiness = {
      overall: 80, strengths: [], gaps: null, next: [], ais: "bad", asOf: "2026-09-18",
    };
    const badHistory = m.makeBackup();
    badHistory.me.history = [{ bad: true }];

    const results = [
      m.restoreBackup(badUrl, { data: true, me: false }).ok,
      m.restoreBackup(badReadiness, { data: true, me: false }).ok,
      m.restoreBackup(badHistory, { data: false, me: true }).ok,
    ];
    return { results, unchanged: before === JSON.stringify([m.S, me.ME]) };
  });
  assert.deepEqual(res, { results: [false, false, false], unchanged: true });
});

appTest("ZIP 폭탄(위조 헤더) 및 잘린 ZIP64 확장 필드 거부", async ({ open, page }) => {
  await open();
  const { deflateRawSync } = await import("node:zlib");
  const { crc32 } = await import("../web/src/lib/zip.js");

  // 1) 45MB 0바이트를 deflate로 압축 후 중앙 디렉터리 uncompressedSize를 1로 위조해 3개 항목(135MB > 128MB MAX_TOTAL) 구성
  const payload = Buffer.alloc(45 * 1024 * 1024);
  const comp = deflateRawSync(payload);
  const crc = crc32(payload);
  const names = ["a.xml", "b.xml", "c.xml"];
  const locals = [];
  const cds = [];
  let offset = 0;
  for (const name of names) {
    const nb = Buffer.from(name);
    const lh = Buffer.alloc(30 + nb.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(1, 22);
    lh.writeUInt16LE(nb.length, 26);
    nb.copy(lh, 30);
    locals.push(lh, comp);

    const cd = Buffer.alloc(46 + nb.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(1, 24); // 위조된 uncompressedSize
    cd.writeUInt16LE(nb.length, 28);
    cd.writeUInt32LE(offset, 42);
    nb.copy(cd, 46);
    cds.push(cd);
    offset += lh.length + comp.length;
  }
  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  const bombB64 = Buffer.concat([...locals, cdBuf, eocd]).toString("base64");

  // 2) 잘린 ZIP64 확장 필드 (0xffffffff 센티넬 + 0x0001 블록에 4바이트만 있음)
  const lh64 = Buffer.alloc(35);
  lh64.writeUInt32LE(0x04034b50, 0);
  lh64.writeUInt16LE(5, 26);
  Buffer.from("x.xml").copy(lh64, 30);
  const extra64 = Buffer.from([0x01, 0x00, 0x04, 0x00, 0x01, 0x00, 0x00, 0x00]);
  const cd64 = Buffer.alloc(46 + 5 + extra64.length);
  cd64.writeUInt32LE(0x02014b50, 0);
  cd64.writeUInt32LE(0xffffffff, 24);
  cd64.writeUInt16LE(5, 28);
  cd64.writeUInt16LE(extra64.length, 30);
  Buffer.from("x.xml").copy(cd64, 46);
  extra64.copy(cd64, 51);
  const eocd64 = Buffer.alloc(22);
  eocd64.writeUInt32LE(0x06054b50, 0);
  eocd64.writeUInt16LE(1, 8);
  eocd64.writeUInt16LE(1, 10);
  eocd64.writeUInt32LE(cd64.length, 12);
  eocd64.writeUInt32LE(lh64.length, 16);
  const bad64B64 = Buffer.concat([lh64, cd64, eocd64]).toString("base64");

  const out = await page.evaluate(async ([b1, b2]) => {
    const zip = await import("/src/lib/zip.js");
    const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    let bombCode = "";
    try { await zip.readZipEntries(decode(b1)); } catch (e) { bombCode = e.code || e.name; }
    let z64Code = "";
    try { zip.listZipEntries(decode(b2)); } catch (e) { z64Code = e.code || e.name; }
    return { bombCode, z64Code };
  }, [bombB64, bad64B64]);
  assert.deepEqual(out, { bombCode: "TOO_BIG", z64Code: "BAD_ZIP64" });
});

appTest("마감일 없는 날짜 거부, setPath 프로토타입 오염 차단, #/dev 실행 시 ME 보존", async ({ open, page }) => {
  await open();
  const out = await page.evaluate(async () => {
    const { deadlineToISO } = await import("/src/lib/dates.js");
    const { setPath, getPath } = await import("/src/ui/bind.js");
    const me = await import("/src/me.js");
    const dev = await import("/src/views/dev.js");

    const feb31 = deadlineToISO("31일 마감", "2026-02-10").iso;
    const protoSet = setPath("__proto__.polluted", "yes");
    const protoGet = getPath("__proto__.toString");
    const polluted = ({}).polluted;

    me.ME.fields.name.value = "실제사용자";
    me.ME.fields.phone.value = "010-5555-6666";
    const beforeMe = JSON.stringify(me.ME.fields);
    const devRes = dev.runAll();
    const afterMe = JSON.stringify(me.ME.fields);

    return {
      feb31,
      protoOk: protoSet.ok,
      protoGet,
      polluted,
      devCount: devRes.length,
      meUnchanged: beforeMe === afterMe,
    };
  });
  assert.equal(out.feb31, null);
  assert.equal(out.protoOk, false);
  assert.equal(out.protoGet, undefined);
  assert.equal(out.polluted, undefined);
  assert.ok(out.devCount >= 100);
  assert.equal(out.meUnchanged, true);
});
