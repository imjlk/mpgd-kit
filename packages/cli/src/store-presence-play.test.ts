import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { assertStorePresence, type StorePresence } from '@mpgd/catalog';

import { initializeDeployConfig } from './deploy-planning.js';
import type {
  PlayAppDetails,
  PlayImage,
  PlayListing,
  PlayStoreListingPort,
} from './play-listing-port.js';
import {
  applyStorePresence,
  planStorePresence,
  renderStorePresencePlan,
  saveStorePresencePlan,
} from './store-presence-command.js';
import {
  applyPlayPresence,
  formatPlayPresencePlan,
  planPlayPresence,
  PlayPresenceApplyError,
  type PlayPresencePlan,
} from './store-presence-play.js';
import { relocateStoreSyncFile, StorePlanStaleError } from './store-sync.js';

const packageName = 'dev.mpgd.store';

/** PNG header bytes (signature, IHDR, IDAT, IEND); `seed` makes the digest differ. */
function png(width: number, height: number, seed: number, colorType = 2): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', Buffer.from([seed & 0xff, (seed >> 8) & 0xff])),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

interface PlayState {
  details: PlayAppDetails;
  listings: Map<string, PlayListing>;
  images: Map<string, PlayImage[]>;
}

interface FakePlay {
  readonly port: PlayStoreListingPort;
  state: PlayState;
  readonly writes: string[];
  readonly edits: string[];
  failOn?: string | undefined;
  /** Play answers uploads with another digest, as if it re-encoded them. */
  reencode?: boolean;
  /** Which digests Play reports for images (default both). */
  digests?: 'both' | 'sha1' | 'none';
  /** Thrown by the next commit instead of committing. */
  commitError?: Error | undefined;
}

const clone = (state: PlayState): PlayState => ({
  details: { ...state.details },
  listings: new Map([...state.listings].map(([key, value]) => [key, { ...value }])),
  images: new Map(
    [...state.images].map(([key, value]) => [key, value.map((image) => ({ ...image }))]),
  ),
});

/** In-memory Play with edit semantics: an edit is a copy, commit replaces the app's state. */
function fakePlay(initial: Partial<PlayState> = {}): FakePlay {
  const open = new Map<string, PlayState>();
  let nextEdit = 0;
  let nextImage = 0;
  const writes: string[] = [];
  const edits: string[] = [];
  const fake: FakePlay = {
    state: {
      details: initial.details ?? { defaultLanguage: 'en-US' },
      listings: initial.listings ?? new Map(),
      images: initial.images ?? new Map(),
    },
    writes,
    edits,
    port: {
      async insertEdit(name) {
        assert.equal(name, packageName);
        nextEdit += 1;
        const id = `edit-${nextEdit}`;
        open.set(id, clone(fake.state));
        edits.push(`insert ${id}`);
        return id;
      },
      async deleteEdit(_name, editId) {
        edits.push(`delete ${editId}`);
        open.delete(editId);
      },
      async commitEdit(input) {
        edits.push(`commit ${input.editId}${input.changesNotSentForReview ? ' not-sent' : ''}`);
        fail('commit');
        if (fake.commitError !== undefined) {
          const error = fake.commitError;
          fake.commitError = undefined;
          throw error;
        }
        const state = edit(input.editId);
        fake.state = state;
        open.delete(input.editId);
      },
      async getDetails(_name, editId) {
        return { ...edit(editId).details };
      },
      async updateDetails(input) {
        writes.push(`details ${JSON.stringify(input.details)}`);
        fail('details');
        edit(input.editId).details = { ...input.details };
      },
      async listListings(_name, editId) {
        return [...edit(editId).listings.values()].map((listing) => ({ ...listing }));
      },
      async updateListing(input) {
        writes.push(`listing ${input.listing.language}`);
        fail(`listing ${input.listing.language}`);
        edit(input.editId).listings.set(input.listing.language, { ...input.listing });
      },
      async listImages(input) {
        const state = edit(input.editId);
        assert.ok(
          state.listings.has(input.language),
          `images of ${input.language} read before it exists`,
        );
        return (state.images.get(`${input.language}/${input.imageType}`) ?? []).map(view);
      },
      async uploadImage(input) {
        writes.push(`upload ${input.language}/${input.imageType} ${path.basename(input.file)}`);
        fail(`upload ${path.basename(input.file)}`);
        const state = edit(input.editId);
        assert.ok(state.listings.has(input.language), 'images go to an existing listing');
        assert.ok(input.mimeType === 'image/png');
        nextImage += 1;
        const bytes = readFileSync(input.file);
        const image = {
          id: `img-${nextImage}`,
          sha256: fake.reencode === true ? 'f'.repeat(64) : sha256(bytes),
          sha1: createHash('sha1').update(bytes).digest('hex'),
        };
        const key = `${input.language}/${input.imageType}`;
        state.images.set(key, [...(state.images.get(key) ?? []), image]);
        return view(image);
      },
      async deleteAllImages(input) {
        writes.push(`deleteall ${input.language}/${input.imageType}`);
        edit(input.editId).images.set(`${input.language}/${input.imageType}`, []);
      },
    },
  };
  function edit(editId: string): PlayState {
    const state = open.get(editId);
    assert.ok(state !== undefined, `edit ${editId} is open`);
    return state;
  }
  function view(image: PlayImage): PlayImage {
    const { sha256: digest256, sha1, ...rest } = image;
    return fake.digests === 'none'
      ? rest
      : fake.digests === 'sha1'
        ? { ...rest, sha1 }
        : { ...image, sha256: digest256 };
  }
  function fail(step: string): void {
    if (fake.failOn === step) {
      fake.failOn = undefined;
      throw new Error(`Play rejected ${step}`);
    }
  }
  return fake;
}

interface Fixture {
  readonly root: string;
  readonly directory: string;
  readonly images: Readonly<Record<string, Buffer>>;
  write(name: string, bytes: Buffer): void;
}

function makeFixture(): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-store-presence-'));
  const directory = path.join(root, 'game');
  mkdirSync(path.join(directory, 'store'), { recursive: true });
  const images: Record<string, Buffer> = {
    'store/icon.png': png(512, 512, 1, 6),
    'store/feature.png': png(1024, 500, 2),
    'store/phone-1.png': png(1080, 1920, 3),
    'store/phone-2.png': png(1080, 1920, 4),
    'store/phone-3.png': png(1080, 1920, 5),
    'store/tablet-1.png': png(1920, 1080, 6),
  };
  const write = (name: string, bytes: Buffer): void => {
    mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    writeFileSync(path.join(directory, name), bytes);
  };
  for (const [name, bytes] of Object.entries(images)) {
    write(name, bytes);
  }
  return { root, directory, images, write };
}

const longDescription = `${'Stack blocks with friends. '.repeat(10)}\nEvery week a new puzzle.`;

function presence(
  overrides: Partial<NonNullable<StorePresence['googlePlay']>> = {},
): StorePresence {
  return assertStorePresence({
    version: '2026-10-27',
    privacyPolicyUrl: 'https://example.com/privacy',
    googlePlay: {
      listings: {
        'en-US': {
          title: 'Block Party',
          shortDescription: 'Stack blocks with friends.',
          fullDescription: longDescription,
          graphics: {
            icon: 'store/icon.png',
            featureGraphic: 'store/feature.png',
            phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'],
            tenInchScreenshots: { files: ['store/tablet-1.png'], complete: true },
          },
        },
        'ko-KR': {
          title: '블록 파티',
          shortDescription: '친구와 블록을 쌓아요.',
          fullDescription: '매주 새 퍼즐.',
        },
      },
      ...overrides,
    },
  });
}

const input = (fixture: Fixture, file: StorePresence = presence()) => ({
  packageName,
  presence: file,
  directory: fixture.directory,
});

// A draft app: Play has an English listing without graphics.
{
  const fixture = makeFixture();
  try {
    const play = fakePlay({
      listings: new Map([
        [
          'en-US',
          { language: 'en-US', title: 'Block', shortDescription: 'Old', fullDescription: 'Old.' },
        ],
      ]),
      details: { defaultLanguage: 'en-US', contactEmail: 'old@example.com' },
    });
    const plan = await planPlayPresence(input(fixture), play.port);
    assert.deepEqual(play.writes, [], 'plan never writes');
    assert.deepEqual(play.edits, ['insert edit-1', 'delete edit-1'], 'plan discards its read edit');
    assert.equal(plan.changed, true);
    assert.equal(plan.imageRemovals, 0);
    const [english, korean] = plan.languages;
    assert.equal(english?.action, 'update');
    assert.deepEqual(
      english?.text.map((change) => change.field),
      ['title', 'shortDescription', 'fullDescription'],
    );
    const title = english?.text[0];
    assert.equal(title?.from, 'Block', 'short texts are shown');
    assert.equal(title?.to, 'Block Party');
    const full = english?.text[2];
    assert.equal(full?.to, undefined, 'long texts show lengths only');
    assert.equal(full?.toLength, [...longDescription].length);
    assert.deepEqual(
      english?.images.map((slot) => [slot.imageType, slot.action, slot.upload.length]),
      [
        ['icon', 'add', 1],
        ['featureGraphic', 'add', 1],
        ['phoneScreenshots', 'add', 2],
        ['tenInchScreenshots', 'add', 1],
      ],
    );
    assert.equal(korean?.action, 'create');
    assert.equal(korean?.language, 'ko-KR');
    assert.match(plan.manual.join('\n'), /Privacy policy .*https:\/\/example\.com\/privacy/u);
    const printed = formatPlayPresencePlan(plan);
    assert.match(printed, /update +en-US/u);
    assert.match(printed, /title: "Block" -> "Block Party"/u);
    assert.match(printed, /fullDescription: 4 chars -> \d+ chars/u);
    assert.match(printed, /\+ store\/phone-1\.png/u);
    assert.match(printed, /create +ko-KR/u);

    await assert.rejects(
      applyPlayPresence({ saved: plan, plan: input(fixture), port: play.port, approved: false }),
      /--approve/u,
    );
    play.edits.length = 0;
    const result = await applyPlayPresence({
      saved: plan,
      plan: input(fixture),
      port: play.port,
      approved: true,
    });
    assert.equal(result.status, 'committed');
    assert.deepEqual(play.writes, [
      'listing en-US',
      'upload en-US/icon icon.png',
      'upload en-US/featureGraphic feature.png',
      'upload en-US/phoneScreenshots phone-1.png',
      'upload en-US/phoneScreenshots phone-2.png',
      'upload en-US/tenInchScreenshots tablet-1.png',
      'listing ko-KR',
    ]);
    assert.deepEqual(play.edits, ['insert edit-2', 'commit edit-2'], 'one edit, committed once');
    assert.equal(play.state.listings.get('ko-KR')?.title, '블록 파티');
    assert.equal(play.state.listings.get('en-US')?.fullDescription, longDescription);

    // A re-run is a no-op: the plan is now empty and the old plan applies as unchanged.
    const again = await planPlayPresence(input(fixture), play.port);
    assert.equal(again.changed, false);
    assert.match(formatPlayPresencePlan(again), /no changes/u);
    play.writes.length = 0;
    play.edits.length = 0;
    const rerun = await applyPlayPresence({
      saved: plan,
      plan: input(fixture),
      port: play.port,
      approved: true,
    });
    assert.equal(rerun.status, 'unchanged');
    assert.deepEqual(play.writes, []);
    assert.deepEqual(play.edits, ['insert edit-4', 'delete edit-4']);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

/** Play already holding the English listing and some images. */
function seededPlay(fixture: Fixture, phone: readonly string[], extra: PlayImage[] = []): FakePlay {
  const images = new Map<string, PlayImage[]>();
  images.set('en-US/phoneScreenshots', [
    ...phone.map((name, index) => ({ id: `old-${index}`, sha256: sha256(fixture.images[name] as Buffer) })),
    ...extra,
  ]);
  images.set('en-US/icon', [
    { id: 'old-icon', sha256: sha256(fixture.images['store/icon.png'] as Buffer) },
  ]);
  return fakePlay({
    listings: new Map([
      [
        'en-US',
        {
          language: 'en-US',
          title: 'Block Party',
          shortDescription: 'Stack blocks with friends.',
          fullDescription: longDescription,
          video: 'https://youtu.be/old',
        },
      ],
      [
        'ja-JP',
        { language: 'ja-JP', title: 'ブロック', shortDescription: 's', fullDescription: 'f' },
      ],
    ]),
    images,
    details: { defaultLanguage: 'ja-JP' },
  });
}

const onlyEnglish = (
  graphics: Record<string, unknown>,
  contact?: Record<string, string>,
): StorePresence =>
  assertStorePresence({
    version: '1',
    googlePlay: {
      listings: {
        'en-US': {
          title: 'Block Party',
          shortDescription: 'Stack blocks with friends.',
          fullDescription: longDescription,
          graphics,
        },
      },
      ...(contact === undefined ? {} : { contact }),
    },
  });

// A plain list adds only what Play lacks and keeps the rest; the video and other languages stay.
{
  const fixture = makeFixture();
  try {
    const play = seededPlay(
      fixture,
      ['store/phone-1.png'],
      [{ id: 'extra', sha256: 'e'.repeat(64) }],
    );
    const file = onlyEnglish({ phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'] });
    const plan = await planPlayPresence(input(fixture, file), play.port);
    const [english] = plan.languages;
    assert.equal(english?.action, 'unchanged', 'the text matches; the video Play has is kept');
    const [slot] = english?.images ?? [];
    assert.equal(slot?.action, 'add');
    assert.deepEqual(
      slot?.upload.map((image) => image.path),
      ['store/phone-2.png'],
    );
    assert.match(slot?.notes.join('\n') ?? '', /keeps 1 image/u);
    assert.deepEqual(plan.remoteOnlyLanguages, ['ja-JP']);
    assert.match(plan.notes.join('\n'), /default language ja-JP is not in the file/u);
    await applyPlayPresence({
      saved: plan,
      plan: input(fixture, file),
      port: play.port,
      approved: true,
    });
    assert.deepEqual(play.writes, ['upload en-US/phoneScreenshots phone-2.png']);
    assert.equal(play.state.images.get('en-US/phoneScreenshots')?.length, 3);

    // Nine images in a plain list are over Play's limit of eight.
    const crowded = seededPlay(
      fixture,
      [],
      Array.from({ length: 7 }, (_, index) => ({
        id: `x${index}`,
        sha256: String(index).repeat(64),
      })),
    );
    await assert.rejects(
      planPlayPresence(
        input(
          fixture,
          onlyEnglish({ phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'] }),
        ),
        crowded.port,
      ),
      /at most 8\. Mark the set complete/u,
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

// A complete set removes what the file drops, only with --confirm-image-removal.
{
  const fixture = makeFixture();
  try {
    const play = seededPlay(fixture, ['store/phone-1.png', 'store/phone-2.png']);
    const file = onlyEnglish({
      icon: 'store/icon.png',
      phoneScreenshots: { files: ['store/phone-3.png', 'store/phone-1.png'], complete: true },
    });
    const plan = await planPlayPresence(input(fixture, file), play.port);
    const slots = plan.languages[0]?.images ?? [];
    assert.equal(slots[0]?.action, 'unchanged', 'the icon matches');
    assert.equal(slots[1]?.action, 'replace');
    assert.deepEqual(
      slots[1]?.remove.map((image) => image.id),
      ['old-1'],
    );
    assert.equal(plan.imageRemovals, 1);
    assert.match(formatPlayPresencePlan(plan), /IMAGE REMOVAL: 1 image/u);
    play.edits.length = 0;
    await assert.rejects(
      applyPlayPresence({
        saved: plan,
        plan: input(fixture, file),
        port: play.port,
        approved: true,
      }),
      /--confirm-image-removal/u,
    );
    assert.deepEqual(play.writes, []);
    assert.deepEqual(
      play.edits,
      ['insert edit-2', 'delete edit-2'],
      'the refused edit is discarded',
    );
    await applyPlayPresence({
      saved: plan,
      plan: input(fixture, file),
      port: play.port,
      approved: true,
      confirmImageRemoval: true,
      changesNotSentForReview: true,
    });
    assert.deepEqual(play.writes, [
      'deleteall en-US/phoneScreenshots',
      'upload en-US/phoneScreenshots phone-3.png',
      'upload en-US/phoneScreenshots phone-1.png',
    ]);
    assert.ok(play.edits.includes('commit edit-3 not-sent'));
    assert.deepEqual(
      play.state.images.get('en-US/phoneScreenshots')?.map((image) => image.sha256),
      [
        sha256(fixture.images['store/phone-3.png'] as Buffer),
        sha256(fixture.images['store/phone-1.png'] as Buffer),
      ],
    );

    // Reordering a complete set re-uploads it but removes nothing: no confirmation needed.
    const reorder = seededPlay(fixture, ['store/phone-1.png', 'store/phone-2.png']);
    const swapped = onlyEnglish({
      phoneScreenshots: { files: ['store/phone-2.png', 'store/phone-1.png'], complete: true },
    });
    const reorderPlan = await planPlayPresence(input(fixture, swapped), reorder.port);
    assert.equal(reorderPlan.imageRemovals, 0);
    assert.equal(reorderPlan.languages[0]?.images[0]?.action, 'replace');
    await applyPlayPresence({
      saved: reorderPlan,
      plan: input(fixture, swapped),
      port: reorder.port,
      approved: true,
    });
    const digest = (name: string): string => sha256(fixture.images[name] as Buffer);
    assert.deepEqual(
      reorder.state.images.get('en-US/phoneScreenshots')?.map((image) => image.sha256),
      [digest('store/phone-2.png'), digest('store/phone-1.png')],
    );
    // A complete set Play already starts with only appends.
    const prefix = seededPlay(fixture, ['store/phone-1.png']);
    const longer = onlyEnglish({
      phoneScreenshots: { files: ['store/phone-1.png', 'store/phone-2.png'], complete: true },
    });
    const prefixPlan = await planPlayPresence(input(fixture, longer), prefix.port);
    assert.equal(prefixPlan.languages[0]?.images[0]?.action, 'add');
    await applyPlayPresence({
      saved: prefixPlan,
      plan: input(fixture, longer),
      port: prefix.port,
      approved: true,
    });
    assert.deepEqual(prefix.writes, ['upload en-US/phoneScreenshots phone-2.png']);
    assert.deepEqual(
      prefix.state.images.get('en-US/phoneScreenshots')?.map((image) => image.sha256),
      [digest('store/phone-1.png'), digest('store/phone-2.png')],
    );
    // A new icon replaces Play's without a removal confirmation.
    fixture.write('store/icon.png', png(512, 512, 99, 6));
    const icon = await planPlayPresence(
      input(fixture, onlyEnglish({ icon: 'store/icon.png' })),
      seededPlay(fixture, []).port,
    );
    assert.equal(icon.languages[0]?.images[0]?.action, 'replace');
    assert.equal(icon.imageRemovals, 0);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

// Stale plans, failures, contact details and re-encoded images.
{
  const fixture = makeFixture();
  try {
    const file = onlyEnglish(
      { phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'] },
      { email: 'help@example.com', website: 'https://example.com' },
    );
    const play = seededPlay(fixture, []);
    const plan = await planPlayPresence(input(fixture, file), play.port);
    assert.deepEqual(
      plan.details?.changes.map((change) => change.field),
      ['contactEmail', 'contactWebsite'],
    );
    assert.deepEqual(plan.details?.write, {
      defaultLanguage: 'ja-JP',
      contactEmail: 'help@example.com',
      contactWebsite: 'https://example.com',
    });

    // Someone edits the listing in Play Console: apply refuses and discards its edit.
    play.state.listings.set('en-US', { ...play.state.listings.get('en-US'), title: 'Renamed' });
    play.edits.length = 0;
    await assert.rejects(
      applyPlayPresence({
        saved: plan,
        plan: input(fixture, file),
        port: play.port,
        approved: true,
      }),
      StorePlanStaleError,
    );
    assert.deepEqual(play.edits, ['insert edit-2', 'delete edit-2']);
    assert.deepEqual(play.writes, []);

    // A graphic changed after the plan: stale too.
    const fresh = seededPlay(fixture, []);
    const freshPlan = await planPlayPresence(input(fixture, file), fresh.port);
    fixture.write('store/phone-2.png', png(1080, 1920, 77));
    await assert.rejects(
      applyPlayPresence({
        saved: freshPlan,
        plan: input(fixture, file),
        port: fresh.port,
        approved: true,
      }),
      /changed since the plan/u,
    );
    fixture.write('store/phone-2.png', fixture.images['store/phone-2.png'] as Buffer);

    // A write fails: the edit is discarded and Play is as it was.
    const failing = seededPlay(fixture, []);
    const failingPlan = await planPlayPresence(input(fixture, file), failing.port);
    const before = clone(failing.state);
    failing.failOn = 'upload phone-2.png';
    failing.edits.length = 0;
    await assert.rejects(
      applyPlayPresence({ saved: failingPlan, plan: input(fixture, file), port: failing.port, approved: true }),
      (error: unknown) => error instanceof PlayPresenceApplyError && error.outcome === 'discarded'
        && /upload of store\/phone-2\.png/u.test(error.message) && /nothing was published/u.test(error.message),
    );
    assert.deepEqual(failing.edits, ['insert edit-2', 'delete edit-2']);
    assert.deepEqual(failing.state, before);
    // Play refuses the commit (a definitive 4xx, for example changes already in
    // review): nothing landed, the edit is discarded and the reason is kept.
    failing.commitError = Object.assign(new Error('Changes are already in review.'), { code: 400 });
    failing.edits.length = 0;
    await assert.rejects(
      applyPlayPresence({
        saved: failingPlan,
        plan: input(fixture, file),
        port: failing.port,
        approved: true,
      }),
      (error: unknown) => error instanceof PlayPresenceApplyError && error.outcome === 'discarded'
        && /already in review/u.test(error.message),
    );
    assert.deepEqual(failing.edits, ['insert edit-3', 'commit edit-3', 'delete edit-3']);
    // The commit fails without an answer: the outcome is unknown, the edit is
    // left alone (it may have been committed), and a fresh plan shows what is left.
    failing.failOn = 'commit';
    failing.edits.length = 0;
    await assert.rejects(
      applyPlayPresence({
        saved: failingPlan,
        plan: input(fixture, file),
        port: failing.port,
        approved: true,
      }),
      (error: unknown) => error instanceof PlayPresenceApplyError && error.outcome === 'unknown',
    );
    assert.deepEqual(
      failing.edits,
      ['insert edit-4', 'commit edit-4'],
      'an uncertain commit is not deleted',
    );
    const committed = await applyPlayPresence({
      saved: failingPlan,
      plan: input(fixture, file),
      port: failing.port,
      approved: true,
    });
    assert.equal(committed.status, 'committed');
    assert.equal(failing.state.details.contactEmail, 'help@example.com');

    // Play answers with another digest (re-encoded): every later apply would
    // upload the image again, so apply stops and discards the edit.
    const reencoding = seededPlay(fixture, []);
    reencoding.reencode = true;
    const reencodePlan = await planPlayPresence(input(fixture, file), reencoding.port);
    const untouchedState = clone(reencoding.state);
    await assert.rejects(
      applyPlayPresence({
        saved: reencodePlan,
        plan: input(fixture, file),
        port: reencoding.port,
        approved: true,
      }),
      (error: unknown) => error instanceof PlayPresenceApplyError && error.outcome === 'discarded'
        && /matches images by digest/u.test(error.message),
    );
    assert.deepEqual(reencoding.state, untouchedState);

    // A file named "..something" inside the directory is fine; a symbolic link out of it is not.
    fixture.write('store/..dots.png', fixture.images['store/phone-3.png'] as Buffer);
    const dotted = await planPlayPresence(
      input(fixture, onlyEnglish({ phoneScreenshots: ['store/..dots.png'] })),
      seededPlay(fixture, []).port,
    );
    assert.equal(dotted.languages[0]?.images[0]?.upload[0]?.path, 'store/..dots.png');
    writeFileSync(
      path.join(fixture.root, 'outside.png'),
      fixture.images['store/phone-3.png'] as Buffer,
    );
    symlinkSync(
      path.join(fixture.root, 'outside.png'),
      path.join(fixture.directory, 'store/link.png'),
    );
    await assert.rejects(
      planPlayPresence(
        input(fixture, onlyEnglish({ phoneScreenshots: ['store/link.png'] })),
        seededPlay(fixture, []).port,
      ),
      /resolves outside/u,
    );

    // Images are checked before Play is asked anything.
    fixture.write('store/phone-1.png', png(1080, 2400, 3));
    const untouched = seededPlay(fixture, []);
    await assert.rejects(
      planPlayPresence(input(fixture, file), untouched.port),
      /twice the short side/u,
    );
    assert.deepEqual(untouched.edits, []);
    fixture.write('store/phone-1.png', png(512, 512, 3).subarray(0, 20));
    await assert.rejects(
      planPlayPresence(input(fixture, file), untouched.port),
      /PNG has no IHDR|not a PNG/u,
    );
    writeFileSync(path.join(fixture.directory, 'store/phone-1.png'), Buffer.from('GIF89a'));
    await assert.rejects(
      planPlayPresence(input(fixture, file), untouched.port),
      /not a PNG or JPEG/u,
    );
    fixture.write('store/phone-1.png', fixture.images['store/phone-1.png'] as Buffer);
    fixture.write('store/phone-dup.png', fixture.images['store/phone-1.png'] as Buffer);
    await assert.rejects(
      planPlayPresence(
        input(
          fixture,
          onlyEnglish({ phoneScreenshots: ['store/phone-1.png', 'store/phone-dup.png'] }),
        ),
        untouched.port,
      ),
      /same image twice/u,
    );
    await assert.rejects(
      planPlayPresence(
        input(fixture, onlyEnglish({ phoneScreenshots: ['store/missing.png'] })),
        untouched.port,
      ),
      /missing\.png is missing/u,
    );
    await assert.rejects(
      planPlayPresence(
        {
          ...input(fixture),
          presence: assertStorePresence({
            version: '1',
            appStore: {
              localizations: {
                'en-US': {
                  name: 'Block',
                  description: 'd',
                  keywords: 'k',
                  supportUrl: 'https://example.com',
                },
              },
            },
          }),
        },
        untouched.port,
      ),
      /no googlePlay section/u,
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

// Digests Play may leave out, line breaks, URL forms, and the contact email.
{
  const fixture = makeFixture();
  try {
    const phone = onlyEnglish({ phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'] });
    // Play reports only SHA-1: images are matched through it.
    const sha1Only = seededPlay(fixture, ['store/phone-1.png']);
    sha1Only.digests = 'sha1';
    for (const images of sha1Only.state.images.values()) {
      for (const image of images) {
        const name = Object.keys(fixture.images).find(
          (candidate) => sha256(fixture.images[candidate] as Buffer) === image.sha256,
        );
        Object.assign(image, {
          sha1: createHash('sha1').update(fixture.images[name ?? ''] ?? Buffer.alloc(0)).digest(
            'hex',
          ),
        });
      }
    }
    const sha1Plan = await planPlayPresence(input(fixture, phone), sha1Only.port);
    assert.deepEqual(
      sha1Plan.languages[0]?.images[0]?.upload.map((image) => image.path),
      ['store/phone-2.png'],
    );
    await applyPlayPresence({
      saved: sha1Plan,
      plan: input(fixture, phone),
      port: sha1Only.port,
      approved: true,
    });
    assert.equal(
      (await planPlayPresence(input(fixture, phone), sha1Only.port)).changed,
      false,
      'converges on SHA-1',
    );
    // Play reports neither: the plan stops instead of re-uploading forever.
    const noDigest = seededPlay(fixture, ['store/phone-1.png']);
    noDigest.digests = 'none';
    await assert.rejects(
      planPlayPresence(input(fixture, phone), noDigest.port),
      /without a SHA-256 or SHA-1/u,
    );
    const noDigestUpload = seededPlay(fixture, []);
    const noDigestPlan = await planPlayPresence(input(fixture, phone), noDigestUpload.port);
    noDigestUpload.digests = 'none';
    await assert.rejects(
      applyPlayPresence({
        saved: noDigestPlan,
        plan: input(fixture, phone),
        port: noDigestUpload.port,
        approved: true,
      }),
      (error: unknown) => error instanceof PlayPresenceApplyError && /cannot confirm it/u.test(error.message),
    );

    // A file saved with CRLF line breaks matches Play's LF text and is written with LF.
    const crlf = assertStorePresence({
      version: '1',
      googlePlay: {
        listings: {
          'en-US': {
            title: 'Block Party',
            shortDescription: 'Stack blocks with friends.',
            fullDescription: longDescription.replace(/\n/gu, '\r\n'),
            video: 'https://YOUTU.BE/old/',
          },
        },
      },
    });
    const lf = seededPlay(fixture, []);
    const crlfPlan = await planPlayPresence(input(fixture, crlf), lf.port);
    assert.deepEqual(
      crlfPlan.languages[0]?.text.map((change) => change.field),
      ['video'],
    );
    assert.equal(crlfPlan.languages[0]?.listing?.fullDescription, longDescription);
    assert.match(crlfPlan.notes.join('\n'), /video differs from Play's only in URL form/u);

    // Contact details without an email Play needs.
    const websiteOnly = onlyEnglish({}, { website: 'https://example.com' });
    await assert.rejects(
      planPlayPresence(input(fixture, websiteOnly), seededPlay(fixture, []).port),
      /Add googlePlay\.contact\.email/u,
    );
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

// A plan moved with --game cannot read outside the saved game directory; "..x" names are inside.
assert.equal(
  relocateStoreSyncFile('/work/game', '/moved', '/work/game/..x.json'),
  path.resolve('/moved', '..x.json'),
);
assert.throws(
  () => relocateStoreSyncFile('/work/game', '/moved', '/work/other.json'),
  /outside its game directory/u,
);
assert.equal(
  relocateStoreSyncFile('/work/game', undefined, '/work/other.json'),
  '/work/other.json',
);

// The command: deployment profile, credential, saved plan, --game.
{
  const fixture = makeFixture();
  try {
    const game = fixture.directory;
    mkdirSync(path.join(game, 'apps/mobile'), { recursive: true });
    writeFileSync(path.join(game, 'apps/mobile/package.json'), '{"name":"mobile"}\n');
    writeFileSync(path.join(game, 'mpgd.targets.json'), `${JSON.stringify({
      targets: {
        android: {
          kind: 'capacitor-android',
          adapter: 'capacitor',
          artifact: 'aab',
          gameApp: '.',
          shellApp: 'apps/mobile',
          webDir: 'apps/mobile/www',
          metadata: { packageId: packageName },
        },
      },
    }, null, 2)}\n`);
    initializeDeployConfig(game);
    const presenceJson = JSON.parse(JSON.stringify(presence())) as StorePresence;
    writeFileSync(
      path.join(game, 'mpgd.store-presence.json'),
      `${JSON.stringify(presenceJson, null, 2)}\n`,
    );
    const serviceAccount = path.join(fixture.root, 'service-account.json');
    writeFileSync(serviceAccount, '{}\n');
    const environment = { MPGD_GOOGLE_PLAY_SERVICE_ACCOUNT: serviceAccount };
    const play = fakePlay({
      listings: new Map([['en-US', { language: 'en-US', title: 'Block' }]]),
    });
    const opened: string[] = [];
    const factory = async (file: string): Promise<PlayStoreListingPort> => {
      opened.push(file);
      return play.port;
    };

    await assert.rejects(
      planStorePresence(
        { game, profile: 'beta', store: 'google-play' },
        {},
        { googlePlay: factory },
      ),
      /MPGD_GOOGLE_PLAY_SERVICE_ACCOUNT/u,
    );
    // A malformed file reports its own error before any credential is read.
    const brokenFile = path.join(fixture.root, 'broken-presence.json');
    writeFileSync(brokenFile, '{"version":"1","googlePlay":{"listings":{}}}\n');
    await assert.rejects(
      planStorePresence(
        { game, profile: 'beta', store: 'google-play', presenceFile: brokenFile },
        {},
        { googlePlay: factory },
      ),
      /needs at least one language/u,
    );
    await assert.rejects(
      planStorePresence({ game, profile: 'beta', store: 'app-store' }, environment, {
        googlePlay: factory,
      }),
      /does not configure ios/u,
    );
    const planned = await planStorePresence(
      { game, profile: 'beta', store: 'google-play' },
      environment,
      { googlePlay: factory },
    );
    assert.deepEqual(opened, [serviceAccount]);
    assert.equal(planned.presenceFile, path.join(game, 'mpgd.store-presence.json'));
    const planFile = path.join(fixture.root, 'presence-plan.json');
    saveStorePresencePlan(planFile, planned);
    assert.throws(() => saveStorePresencePlan(planFile, planned), /EEXIST/u);
    const savedPlan = JSON.parse(readFileSync(planFile, 'utf8')) as { plan: PlayPresencePlan };
    assert.ok(
      savedPlan.plan.languages.every((language) =>
        language.images.every((slot) => slot.upload.every((image) => !path.isAbsolute(image.path))),
      ),
      'the plan names graphics relative to the presence file',
    );

    await assert.rejects(
      applyStorePresence({ planFile, approved: false }, environment, { googlePlay: factory }),
      /--approve/u,
    );
    const malformed = path.join(fixture.root, 'malformed.json');
    writeFileSync(malformed, '{"schemaVersion":1,"kind":"mpgd-store-products-plan"}\n');
    await assert.rejects(
      applyStorePresence({ planFile: malformed, approved: true }, environment, {
        googlePlay: factory,
      }),
      /Saved store presence plan is malformed/u,
    );

    // The game moved to another checkout: --game re-reads the files there.
    const moved = path.join(fixture.root, 'moved');
    cpSync(game, moved, { recursive: true });
    writeFileSync(path.join(game, 'mpgd.store-presence.json'), '{"version":"gone"}\n');
    const applied = await applyStorePresence(
      { planFile, game: moved, approved: true },
      environment,
      { googlePlay: factory },
    );
    assert.equal(applied.status, 'committed');
    assert.equal(play.state.listings.get('ko-KR')?.title, '블록 파티');
    // Relative --presence paths resolve against the current directory.
    const relative = path.relative(process.cwd(), path.join(moved, 'mpgd.store-presence.json'));
    const replanned = await planStorePresence(
      { game: moved, profile: 'beta', store: 'google-play', presenceFile: relative },
      environment,
      { googlePlay: factory },
    );
    assert.equal(replanned.plan.changed, false);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

// Publishing warnings: Play's default language listing, counted after apply.
{
  const fixture = makeFixture();
  try {
    const englishListing: PlayListing = {
      language: 'en-US',
      title: 'Block Party',
      shortDescription: 'Stack blocks with friends.',
      fullDescription: longDescription,
    };
    const digest = (name: string): string => sha256(fixture.images[name] as Buffer);
    const playWith = (
      images: Record<string, readonly string[]>,
      defaultLanguage = 'en-US',
    ): FakePlay =>
      fakePlay({
        listings: new Map([['en-US', { ...englishListing }]]),
        images: new Map(
          Object.entries(images).map(([slot, names]) => [
            `en-US/${slot}`,
            names.map((name, index) => ({ id: `${slot}-${index}`, sha256: digest(name) })),
          ]),
        ),
        details: { defaultLanguage },
      });
    const warningsOf = async (
      play: FakePlay,
      graphics: Record<string, unknown>,
    ): Promise<readonly string[]> =>
      (await planPlayPresence(input(fixture, onlyEnglish(graphics)), play.port)).warnings;
    // Play's state as slot -> image names; the same shape as graphics for the screenshot sets.
    const complete = {
      icon: ['store/icon.png'],
      featureGraphic: ['store/feature.png'],
      phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'],
      tenInchScreenshots: ['store/tablet-1.png'],
    };

    // One phone screenshot warns; two do not.
    const one = await warningsOf(playWith({ ...complete, phoneScreenshots: [] }), {
      phoneScreenshots: ['store/phone-1.png'],
    });
    assert.equal(one.length, 1, one.join('\n'));
    assert.match(
      one[0] ?? '',
      /^en-US \(Play's default language\) has 1 phoneScreenshots after apply; Play needs at least 2/u,
    );
    assert.deepEqual(
      await warningsOf(playWith({ ...complete, phoneScreenshots: [] }), {
        phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png'],
      }),
      [],
    );

    // A missing tablet set warns, and says Play does not require one.
    const noTablet = await warningsOf(playWith({ ...complete, tenInchScreenshots: [] }), {});
    assert.equal(noTablet.length, 1, noTablet.join('\n'));
    assert.match(
      noTablet[0] ?? '',
      /no sevenInchScreenshots or tenInchScreenshots after apply; Play does not require/u,
    );
    // Either tablet size is enough.
    assert.deepEqual(
      await warningsOf(playWith({ ...complete, tenInchScreenshots: [] }), {
        sevenInchScreenshots: ['store/tablet-1.png'],
      }),
      [],
    );

    // A draft listing: everything Play needs is missing, and the file completes it in the same apply.
    const draft = playWith({});
    const before = await warningsOf(draft, {});
    assert.deepEqual(
      before.map(
        (warning) => /has (no icon|no featureGraphic|0 phoneScreenshots|no sevenInch)/u.exec(warning)?.[1],
      ),
      ['no icon', 'no featureGraphic', '0 phoneScreenshots', 'no sevenInch'],
    );
    const completed = await planPlayPresence(
      input(
        fixture,
        onlyEnglish({ ...complete, icon: 'store/icon.png', featureGraphic: 'store/feature.png' }),
      ),
      draft.port,
    );
    assert.deepEqual(completed.warnings, [], 'the file completes every set in the same apply');
    // Play's images count too: the file adds one phone screenshot to the one Play holds.
    assert.deepEqual(
      await warningsOf(playWith({ ...complete, phoneScreenshots: ['store/phone-1.png'] }), {
        phoneScreenshots: ['store/phone-2.png'],
      }),
      [],
    );
    // A complete set that leaves one phone screenshot warns.
    const shrunk = await planPlayPresence(
      input(
        fixture,
        onlyEnglish({ phoneScreenshots: { files: ['store/phone-1.png'], complete: true } }),
      ),
      playWith({ ...complete, phoneScreenshots: ['store/phone-1.png', 'store/phone-2.png', 'store/phone-3.png'] }).port,
    );
    assert.equal(shrunk.imageRemovals, 2);
    assert.match(shrunk.warnings.join('\n'), /has 1 phoneScreenshots after apply/u);

    // Only the default language: translations show its graphics when they have none.
    const japanese = await planPlayPresence(
      input(fixture, onlyEnglish({})),
      playWith(complete, 'ja-JP').port,
    );
    assert.ok(japanese.warnings.length > 0);
    assert.ok(
      japanese.warnings.every((warning) => warning.startsWith("ja-JP (Play's default language)")),
    );
    assert.deepEqual(
      (await planPlayPresence(input(fixture), playWith(complete).port)).warnings,
      [],
      'ko-KR without graphics does not warn',
    );

    // The default language is created by the apply: only the file's graphics count.
    const empty = (): FakePlay => fakePlay({ details: { defaultLanguage: 'en-US' } });
    assert.deepEqual(
      (await planPlayPresence(
        input(fixture, onlyEnglish({ ...complete, icon: 'store/icon.png', featureGraphic: 'store/feature.png' })),
        empty().port,
      )).warnings,
      [],
    );
    const created = await planPlayPresence(
      input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
      empty().port,
    );
    assert.equal(created.languages[0]?.action, 'create');
    assert.equal(created.warnings.length, 4, created.warnings.join('\n'));
    // Without a default language nothing is checked, and the plan says so.
    const unknown = await planPlayPresence(
      input(fixture, onlyEnglish({})),
      fakePlay({ listings: new Map([['en-US', { ...englishListing }]]), details: {} }).port,
    );
    assert.deepEqual(unknown.warnings, []);
    assert.match(unknown.notes.join('\n'), /no default language/u);
    const blank = await planPlayPresence(
      input(fixture, onlyEnglish({})),
      fakePlay({
        listings: new Map([['en-US', { ...englishListing }]]),
        details: { defaultLanguage: '' },
      }).port,
    );
    assert.deepEqual(blank.warnings, [], 'an empty default language is no default language');
    assert.match(blank.notes.join('\n'), /no default language/u);
    assert.doesNotMatch(blank.notes.join('\n'), /default language +is not in the file/u);

    // A failed read for the warnings is a note; the plan is still made. A cancelled read is not swallowed.
    const flaky = playWith(complete);
    const failing = (error: Error): PlayStoreListingPort => ({
      ...flaky.port,
      listImages: async (target) => {
        if (target.imageType === 'featureGraphic') {
          throw error;
        }
        return flaky.port.listImages(target);
      },
    });
    const unread = await planPlayPresence(
      input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
      failing(new Error('Play answered 503')),
    );
    assert.deepEqual(unread.warnings, []);
    assert.match(
      unread.notes.join('\n'),
      /Play's en-US images could not be read \(Play answered 503\), so the listing's publishing graphics were not checked/u,
    );
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    await assert.rejects(
      planPlayPresence(
        input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
        failing(abort),
      ),
      /aborted/u,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      planPlayPresence(
        {
          ...input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
          signal: controller.signal,
        },
        failing(new Error('Play answered 503')),
      ),
      /503/u,
    );

    // Printed, carried by --json, and never block apply.
    const play = playWith({});
    const plan = await planPlayPresence(
      input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
      play.port,
    );
    assert.equal(plan.warnings.length, 4);
    const printed = formatPlayPresencePlan(plan);
    for (const warning of plan.warnings) {
      assert.ok(printed.includes(`  warning   ${warning}`), printed);
    }
    const file = {
      schemaVersion: 1,
      kind: 'mpgd-store-presence-plan',
      gameRoot: fixture.directory,
      profile: 'beta',
      presenceFile: path.join(fixture.directory, 'mpgd.store-presence.json'),
      plan,
    } as const;
    const json = JSON.parse(renderStorePresencePlan(file, true)) as { plan: PlayPresencePlan };
    assert.deepEqual(json.plan.warnings, plan.warnings);
    assert.equal(renderStorePresencePlan(file, false), printed);
    // Apply reads only the slots the file names: warnings are not computed there.
    const reads: string[] = [];
    const counting: PlayStoreListingPort = {
      ...play.port,
      listImages: async (target) => {
        reads.push(target.imageType);
        return play.port.listImages(target);
      },
    };
    const applied = await applyPlayPresence({
      saved: plan,
      plan: input(fixture, onlyEnglish({ phoneScreenshots: ['store/phone-1.png'] })),
      port: counting,
      approved: true,
    });
    assert.equal(applied.status, 'committed');
    assert.deepEqual(play.writes, ['upload en-US/phoneScreenshots phone-1.png']);
    assert.deepEqual(reads, ['phoneScreenshots']);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

console.info('Google Play store presence sync tests passed.');
