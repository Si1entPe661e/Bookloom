import { expect, test, type Page } from "@playwright/test";
import type { Project } from "../../src/core/model";
import { imageTaskCurrent, statesAt } from "../../src/core/visuals";
import { after, laterClauses, leaks } from "../support/book";
import { calls, desktop, type ModelScript } from "./support/desktop";
import { draft, savedDraft } from "./support/state";
import * as ui from "./support/analysis";

const source =
  "第一章 初见\n林舟穿着灰色旧外套。\n林舟走进旧码头。\n第二章 回溯\n十年前，林舟曾是隐秘组织的首领。";

// Each analysed paragraph yields one grounded state fact quoting it; by
// default only the first paragraph of the request does.
const facts: ModelScript = (call, arg) => {
  if (call.command !== "codex_analyse") return undefined;
  if (arg.hang) return "hang";
  const blocks = call.data.blocks as { blockId: string; text: string }[];
  return {
    facts: (arg.every ? blocks : blocks.slice(0, 1)).map((b) => ({
      subject: arg.subject,
      entityKind: "character",
      kind: "state",
      value: b.text,
      certainty: "explicit",
      storyTime: null,
      evidence: [{ blockId: b.blockId, quote: b.text }],
    })),
  };
};
const subject = "林舟";
const block = (p: Project, chapter: number, i: number) =>
  p.chapters[chapter].blocks[i];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bookloom-surface", "studio");
    localStorage.setItem("bookloom-creation-editor", "true");
  });
});

async function analysed(page: Page, every = false, to = 0) {
  await desktop(page, facts, { subject, every });
  const p = await ui.openNovel(page, "雨舟.txt", source);
  await ui.connectAccount(page);
  await ui.openSettings(page);
  await ui.analyse(page, block(p, 0, to).id);
  return savedDraft(page, (d) =>
    d.production.tasks.some((t) => t.status === "completed"),
  );
}

test("outside the desktop app the account screen offers no connection or login", async ({
  page,
}) => {
  await page.goto("/");
  await ui.showAccount(page);
  expect(await ui.accountActions(page)).toEqual({
    connect: false,
    login: false,
  });
});

test("a failed login cancellation keeps provider details private and releases the account controls", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const secret = "private credential fixture";
  await desktop(
    page,
    (call, arg) => {
      if (call.command === "codex_connect")
        return {
          executable: "/fixture/codex",
          accountType: null,
          models: [],
          advertisedImageGeneration: null,
          rateLimits: null,
        };
      if (call.command === "codex_login") return { loginId: "fixture-login" };
      if (call.command === "codex_cancel_login")
        throw { code: "rpcFailed", message: arg.secret };
      return undefined;
    },
    { secret },
  );
  await page.goto("/");
  await ui.connectAccount(page, { close: false });
  await ui.startLogin(page);
  await ui.cancelLogin(page);
  await expect
    .poll(async () => (await calls(page, "codex_cancel_login")).length)
    .toBe(1);
  await expect
    .poll(() => ui.accountActions(page))
    .toMatchObject({
      connect: true,
    });
  expect(await ui.pageText(page)).not.toContain(secret);
  expect(errors).toEqual([]);
});

test("grounded candidates are reviewed, corrected and saved separately from art choices", async ({
  page,
}) => {
  await desktop(page, facts, { subject });
  const p = await ui.openNovel(page, "雨舟.txt", source);
  await ui.connectAccount(page);
  // Text analysis is not reported as working before the account has used it.
  const unused = await ui.accountCapabilities(page);
  expect(unused.text).toBe(unused.image);
  await ui.openSettings(page);
  const boundary = after(p, 0, 0);
  await ui.analyse(page, boundary.blockId!);
  const analysed = await savedDraft(page, (d) => d.knowledge.facts.length > 0);
  const [sent] = await calls(page, "codex_analyse");
  expect((await calls(page, "codex_analyse")).map((c) => c.kind)).toEqual([
    "facts",
  ]);
  expect(JSON.stringify(sent.data)).toContain(block(p, 0, 0).text);
  expect(leaks(JSON.stringify(sent.data), laterClauses(p, boundary))).toEqual(
    [],
  );
  const [candidate] = analysed.knowledge.facts;
  expect(candidate).toMatchObject({ review: "candidate", subject });
  expect(candidate.evidence.map((e) => e.blockId)).toEqual([block(p, 0, 0).id]);
  expect(analysed.production.tasks).toMatchObject([
    { status: "completed", usage: null },
  ]);
  const used = await ui.accountCapabilities(page);
  expect(used.text).not.toBe(unused.text);
  expect(used.image).toBe(unused.image);

  const correction = { value: "外套为灰色，略显陈旧。", storyTime: "初见时" };
  await ui.correctFact(page, candidate.value, correction);
  await ui.addArtChoice(page, "林舟的发色", "深棕色");
  const saved = await savedDraft(
    page,
    (d) =>
      d.knowledge.artChoices.length > 0 &&
      d.knowledge.facts[0].review === "confirmed",
  );
  expect(saved.knowledge.facts).toMatchObject([
    {
      id: candidate.id,
      review: "confirmed",
      ...correction,
      evidence: candidate.evidence,
    },
  ]);
  expect(saved.knowledge.facts[0].history.map((h) => h.value)).toContain(
    candidate.value,
  );
  expect(saved.knowledge.artChoices).toMatchObject([
    { label: "林舟的发色", value: "深棕色", confirmed: true, entityId: null },
  ]);

  await page.reload();
  expect(await draft(page)).toMatchObject({ knowledge: saved.knowledge });
  await ui.openSettings(page);
  expect(await ui.factShown(page, correction.value)).toBe(true);
});

test("an unknown cancellation stays recorded, keeps raw errors private and is never retried automatically", async ({
  page,
}) => {
  await desktop(page, facts, { subject, hang: true });
  const p = await ui.openNovel(page, "雨舟.txt", source);
  await ui.connectAccount(page);
  await ui.openSettings(page);
  expect(await ui.trySwitchBook(page)).toBe(true);
  await ui.analyse(page, block(p, 0, 0).id);
  await expect
    .poll(async () => (await calls(page, "codex_analyse")).length)
    .toBe(1);
  // The running request keeps the book open.
  expect(await ui.trySwitchBook(page)).toBe(false);
  await ui.cancelProduction(page);
  const saved = await savedDraft(page, (d) =>
    d.production.tasks.some((t) => t.status === "unknown"),
  );
  // Raw provider detail from the desktop fake's cancellation.
  const raw = "raw provider detail";
  expect(saved.production.tasks[0].message ?? "").not.toContain(raw);
  expect(await ui.pageText(page)).not.toContain(raw);
  expect(await calls(page, "codex_analyse")).toHaveLength(1);
  // A charged attempt is not undone.
  expect(await ui.canUndo(page)).toBe(false);

  await page.reload();
  await ui.openSettings(page);
  expect((await draft(page))!.production.tasks).toMatchObject([
    { id: saved.production.tasks[0].id, status: "unknown" },
  ]);
  expect(await calls(page, "codex_analyse")).toHaveLength(0);
});

// A confirmed character with an art choice and a confirmed state.
async function character(page: Page) {
  const p = await analysed(page);
  await ui.confirmFact(page, p.knowledge.facts[0].value);
  await ui.openCharacters(page);
  await ui.addCharacterArt(page, "脸型", "椭圆脸");
  await ui.addState(page, { label: "初见的灰色外套", storyTime: "初见时" });
  return savedDraft(page, (d) => d.knowledge.visualStates.length > 0);
}
const generated = (page: Page, n: number) =>
  savedDraft(
    page,
    (d) =>
      d.production.imageTasks.filter(
        (t) => t.status === "completed" && t.resultAssetId,
      ).length === n,
  );

test("the character view settles with no character before any fact is confirmed", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await ui.openNovel(page, "测试.txt", source);
  await ui.openSettings(page);
  await ui.openCharacters(page);
  await expect.poll(() => ui.selectedCharacter(page)).toBe("");
  expect(await ui.canAddState(page)).toBe(false);
  const p = await savedDraft(page);
  expect(p.knowledge.entities).toEqual([]);
  expect(p.knowledge.visualStates).toEqual([]);
  expect(errors).toEqual([]);
});

test("a character state and reviewed reference are reused in a bounded illustration request", async ({
  page,
}) => {
  const p = await character(page);
  const [state] = p.knowledge.visualStates;
  expect(state).toMatchObject({
    label: "初见的灰色外套",
    storyTime: "初见时",
    confirmed: true,
    factIds: [p.knowledge.facts[0].id],
    artChoiceIds: p.knowledge.artChoices.map((c) => c.id),
  });
  await ui.generateImage(page, { composition: "半身正面，背景留白" });
  let d = await generated(page, 1);
  await ui.reviewImage(page);
  d = await savedDraft(page, (d) => !!d.production.imageTasks[0].review);
  const reference = d.assets.find(
    (a) => a.id === d.production.imageTasks[0].resultAssetId,
  )!;
  expect(reference.review).toBe("confirmed");
  await expect.poll(() => ui.offeredReferences(page)).toEqual([reference.name]);

  await ui.chooseImageKind(page, "illustration");
  await ui.generateImage(page, {
    composition: "侧面中景，人物在左侧",
    references: [reference.name],
  });
  d = await generated(page, 2);
  const requests = await calls(page, "codex_generate");
  expect(requests.map((c) => (c.args.references as string[]).length)).toEqual([
    0, 1,
  ]);
  const scene = d.production.imageTasks[1];
  expect(scene).toMatchObject({ kind: "illustration", stateId: state.id });
  expect(scene.dependencies.references.map((r) => r.id)).toEqual([
    reference.id,
  ]);
  const sent = JSON.stringify(requests[1].data);
  expect(requests[1].data.artChoices).toEqual([
    { label: "脸型", value: "椭圆脸" },
  ]);
  expect(sent).toContain(block(p, 0, 0).text);
  expect(leaks(sent, laterClauses(p, scene.boundary))).toEqual([]);

  await ui.reviewImage(page);
  d = await savedDraft(page, (d) =>
    d.production.imageTasks.every((t) => t.review),
  );
  expect(d.illustrations.map((i) => i.assetId)).toEqual([scene.resultAssetId]);
  await page.reload();
  expect(await draft(page)).toMatchObject({
    production: { imageTasks: d.production.imageTasks },
    illustrations: d.illustrations,
  });
  await ui.openSettings(page);
  await ui.openCharacters(page);
  await expect.poll(() => ui.selectedState(page)).toBe(state.id);
  await expect.poll(() => ui.resultImages(page)).toBe(2);
});

test("a manually imported reference is reviewed without a model request", async ({
  page,
}) => {
  await character(page);
  await ui.importReference(page, "人物主参考.png");
  let d = await savedDraft(page, (d) => d.assets.some((a) => a.reference));
  const imported = d.assets.find((a) => a.reference)!;
  expect(imported.review).not.toBe("confirmed");
  await expect.poll(() => ui.offeredReferences(page)).toEqual([]);
  const review = await ui.openReferenceReview(page, imported.name);
  expect(await review.canConfirm()).toBe(false);
  await review.confirm();
  d = await savedDraft(page, (d) =>
    d.assets.some((a) => a.id === imported.id && a.review === "confirmed"),
  );
  expect(
    d.assets.find((a) => a.id === imported.id)!.reference!.reviewedAt,
  ).toBeTruthy();
  await expect.poll(() => ui.offeredReferences(page)).toEqual([imported.name]);
  expect(await calls(page, "codex_generate")).toEqual([]);
});

test("cover requests begin before the story and omit character settings", async ({
  page,
}) => {
  const p = await character(page);
  await ui.chooseImageKind(page, "cover");
  await ui.generateImage(page, { composition: "雨滴与留白" });
  const d = await generated(page, 1);
  const [cover] = d.production.imageTasks;
  expect(cover).toMatchObject({
    kind: "cover",
    entityId: null,
    stateId: null,
    boundary: {
      chapterId: p.chapters[0].id,
      blockId: block(p, 0, 0).id,
      edge: "before",
    },
  });
  const [request] = await calls(page, "codex_generate");
  expect(request.data).toMatchObject({
    source: [],
    facts: [],
    artChoices: [],
    person: null,
  });
  await ui.reviewImage(page);
  await savedDraft(page, (d) =>
    d.assets.some(
      (a) => a.id === cover.resultAssetId && a.review === "confirmed",
    ),
  );
});

// The image is kept with its bytes but is no longer current, so it must be
// reviewed again before use.
async function staleButKept(page: Page, d: Project, taskId: string) {
  const task = d.production.imageTasks.find((t) => t.id === taskId)!;
  expect(d.assets.map((a) => a.id)).toContain(task.resultAssetId);
  expect(await ui.savedAssetBytes(page)).toContain(task.resultAssetId);
  expect(imageTaskCurrent(d, task)).toBe(false);
}

test("undoing a state edit keeps the returned image bytes and the charged attempt", async ({
  page,
}) => {
  const p = await character(page);
  await ui.generateImage(page);
  const d = await generated(page, 1);
  const [task] = d.production.imageTasks;
  await ui.undo(page);
  const undone = await savedDraft(
    page,
    (u) => u.knowledge.visualStates.length < p.knowledge.visualStates.length,
  );
  expect(undone.production).toEqual(d.production);
  await staleButKept(page, undone, task.id);
  await page.reload();
  const reopened = (await draft(page))!;
  expect(reopened.production.tasks).toHaveLength(1);
  expect(reopened.production.imageTasks).toEqual(d.production.imageTasks);
  await staleButKept(page, reopened, task.id);
  await ui.openSettings(page);
  await ui.openCharacters(page);
  await expect.poll(() => ui.resultImages(page)).toBe(1);
});

test("a state's last position expires it independently of story time", async ({
  page,
}) => {
  const p = await character(page);
  const [state] = p.knowledge.visualStates;
  const first = block(p, 0, 0);
  await ui.editState(page, { storyTime: "十年前", until: first.id });
  const d = await savedDraft(
    page,
    (d) => d.knowledge.visualStates[0].version === 2,
  );
  const edited = d.knowledge.visualStates[0];
  expect(edited).toMatchObject({
    id: state.id,
    storyTime: "十年前",
    allowedUntil: { blockId: first.id },
  });
  expect(edited.history).toMatchObject([
    { version: 1, storyTime: "初见时", allowedUntil: null },
  ]);
  await expect.poll(() => ui.selectedState(page)).toBe(state.id);
  // Later in the same chapter the state no longer applies, whatever its story time.
  const second = block(p, 0, 1);
  await ui.readTo(page, second.id);
  await expect.poll(() => ui.selectedState(page)).toBe("");
  expect(statesAt(d, after(d, 0, 1)).map((s) => s.id)).not.toContain(state.id);
});

test("splitting mixed identity facts keeps images for review, lets the state be repaired and merges back", async ({
  page,
}) => {
  const p = await analysed(page, true, 1);
  const [docked, dock] = p.knowledge.facts;
  expect([docked, dock].map((f) => f.evidence[0].blockId)).toEqual([
    block(p, 0, 0).id,
    block(p, 0, 1).id,
  ]);
  for (const f of p.knowledge.facts) await ui.confirmFact(page, f.value);
  await ui.openCharacters(page);
  await ui.addState(page, { label: "码头状态" });
  let d = await savedDraft(page, (d) => d.knowledge.visualStates.length > 0);
  const [state] = d.knowledge.visualStates;
  const original = docked.entityId!;
  expect(state.factIds).toEqual([docked.id, dock.id]);
  await ui.generateImage(page);
  await generated(page, 1);
  await ui.reviewImage(page);
  d = await savedDraft(page, (d) => !!d.production.imageTasks[0].review);
  const [task] = d.production.imageTasks;

  await ui.splitIdentity(page, "林舟（码头）", [dock.value]);
  d = await savedDraft(page, (d) => d.knowledge.identityChanges.length === 1);
  const split = d.knowledge.entities.find((e) => e.id !== original)!;
  expect(split.name).toBe("林舟（码头）");
  expect(
    Object.fromEntries(d.knowledge.facts.map((f) => [f.id, f.entityId])),
  ).toEqual({ [docked.id]: original, [dock.id]: split.id });
  // The state used both people's facts, so it waits for confirmation.
  expect(d.knowledge.visualStates[0]).toMatchObject({
    entityId: original,
    confirmed: false,
  });
  await staleButKept(page, d, task.id);

  await ui.editState(page, { without: [dock.value] }, state.label);
  d = await savedDraft(page, (d) => d.knowledge.visualStates[0].confirmed);
  expect(d.knowledge.visualStates[0]).toMatchObject({
    entityId: original,
    factIds: [docked.id],
    version: 3,
  });

  await ui.chooseCharacter(page, split.id);
  await ui.mergeIdentity(page, original);
  d = await savedDraft(page, (d) => d.knowledge.identityChanges.length === 2);
  expect(d.knowledge.identityChanges.map((c) => c.kind)).toEqual([
    "split",
    "merge",
  ]);
  expect(d.knowledge.entities.map((e) => e.id)).toEqual([original]);
  expect(d.knowledge.facts.every((f) => f.entityId === original)).toBe(true);
  await staleButKept(page, d, task.id);

  await page.reload();
  expect((await draft(page))!.knowledge).toEqual(d.knowledge);
  await ui.openSettings(page);
  await ui.readTo(page, block(p, 0, 1).id);
  await ui.openCharacters(page);
  await expect.poll(() => ui.selectedCharacter(page)).toBe(original);
  await expect.poll(() => ui.resultImages(page)).toBe(1);
});

// A reference that was generated and reviewed for the character's state.
async function reviewedReference(page: Page) {
  await character(page);
  await ui.generateImage(page);
  await generated(page, 1);
  await ui.reviewImage(page);
  return savedDraft(page, (d) => !!d.production.imageTasks[0].review);
}

test("editing an art choice keeps the old image and asks for a fresh review", async ({
  page,
}) => {
  const p = await reviewedReference(page);
  const [choice] = p.knowledge.artChoices;
  await ui.editCharacterArt(page, choice.label, "圆脸");
  const d = await savedDraft(
    page,
    (d) => d.knowledge.artChoices[0].version === 2,
  );
  expect(d.knowledge.artChoices[0]).toMatchObject({
    id: choice.id,
    value: "圆脸",
  });
  expect(d.knowledge.artChoices[0].history.map((c) => c.value)).toContain(
    choice.value,
  );
  await staleButKept(page, d, p.production.imageTasks[0].id);
  await expect.poll(() => ui.offeredReferences(page)).toEqual([]);
});

test("an old generated image is re-reviewed for the current state without a new model call", async ({
  page,
}) => {
  const p = await reviewedReference(page);
  const old = p.assets.find(
    (a) => a.id === p.production.imageTasks[0].resultAssetId,
  )!;
  await ui.editCharacterArt(page, p.knowledge.artChoices[0].label, "圆脸");
  await savedDraft(page, (d) => d.knowledge.artChoices[0].version === 2);
  await ui.reuseForCurrentState(page, { name: old.name, imported: false });
  let d = await savedDraft(page, (d) =>
    d.assets.some((a) => a.reference?.reboundFrom === old.id),
  );
  const copy = d.assets.find((a) => a.reference?.reboundFrom === old.id)!;
  expect(copy).toMatchObject({ sha256: old.sha256 });
  expect(copy.review).not.toBe("confirmed");
  await ui.reviewReference(page, copy.name);
  d = await savedDraft(page, (d) =>
    d.assets.some((a) => a.id === copy.id && a.review === "confirmed"),
  );
  await expect.poll(() => ui.offeredReferences(page)).toEqual([copy.name]);
  expect(await calls(page, "codex_generate")).toHaveLength(1);

  await page.reload();
  expect((await draft(page))!.assets).toEqual(d.assets);
  expect(await ui.savedAssetBytes(page)).toEqual(
    expect.arrayContaining([old.id, copy.id]),
  );
  await ui.openSettings(page);
  await ui.openCharacters(page);
  await expect.poll(() => ui.offeredReferences(page)).toEqual([copy.name]);
  await expect.poll(() => ui.resultImages(page)).toBe(2);
});

test("an imported reference stays reachable after its state moves to a split identity", async ({
  page,
}) => {
  const p = await character(page);
  await ui.importReference(page, "原人物.png");
  let d = await savedDraft(page, (d) => d.assets.some((a) => a.reference));
  const imported = d.assets.find((a) => a.reference)!;
  await ui.reviewReference(page, imported.name);
  await savedDraft(page, (d) => d.assets[0].review === "confirmed");
  await ui.splitIdentity(page, "码头人物", "all");
  d = await savedDraft(page, (d) => d.knowledge.identityChanges.length === 1);
  const moved = d.knowledge.entities.find((e) => e.name === "码头人物")!;
  // Every setting of the state went along, so the state moved with them.
  expect(d.knowledge.visualStates[0]).toMatchObject({
    id: p.knowledge.visualStates[0].id,
    entityId: moved.id,
    version: 2,
    confirmed: true,
  });
  await expect
    .poll(() => ui.selectedState(page))
    .toBe(d.knowledge.visualStates[0].id);
  await expect.poll(() => ui.offeredReferences(page)).toEqual([]);

  await ui.reuseForCurrentState(page, { name: imported.name, imported: true });
  d = await savedDraft(page, (d) =>
    d.assets.some((a) => a.reference?.reboundFrom === imported.id),
  );
  const copy = d.assets.find((a) => a.reference?.reboundFrom === imported.id)!;
  expect(copy.reference).toMatchObject({
    entityId: moved.id,
    stateId: d.knowledge.visualStates[0].id,
  });
  await ui.reviewReference(page, copy.name);
  await savedDraft(page, (d) =>
    d.assets.some((a) => a.id === copy.id && a.review === "confirmed"),
  );
  await expect.poll(() => ui.offeredReferences(page)).toEqual([copy.name]);
  expect(await calls(page, "codex_generate")).toEqual([]);
});
