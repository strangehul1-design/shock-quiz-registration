import test from "node:test";
import assert from "node:assert/strict";
import { createStore, TEAMS } from "../src/store.js";

test("registrations are unique and distribute evenly up to the configured capacity", () => {
  const store = createStore(":memory:");
  try {
    store.updateSettings({ capacity: 32, isOpen: true });

    for (let index = 1; index <= 32; index += 1) {
      store.register({
        telegramId: String(index),
        fullName: `Участник ${index}`,
        username: null
      });
    }

    const status = store.getStatus();
    assert.equal(status.registered, 32);
    assert.equal(status.remaining, 0);
    assert.deepEqual(status.teams.map((team) => team.count), [8, 8, 8, 8]);
    assert.throws(
      () => store.register({ telegramId: "1", fullName: "Повтор", username: null }),
      { code: "ALREADY_REGISTERED" }
    );
    assert.throws(
      () => store.register({ telegramId: "33", fullName: "Новый", username: null }),
      { code: "REGISTRATION_FULL" }
    );
  } finally {
    store.close();
  }
});

test("registration stays closed by default and enforces a valid capacity", () => {
  const store = createStore(":memory:");
  try {
    assert.equal(store.getStatus().isOpen, false);
    assert.throws(
      () => store.register({ telegramId: "1", fullName: "Участник", username: null }),
      { code: "REGISTRATION_CLOSED" }
    );
    store.updateSettings({ capacity: 4, isOpen: true });
    for (let index = 1; index <= 4; index += 1) {
      store.register({ telegramId: String(index), fullName: `Участник ${index}`, username: null });
    }
    assert.throws(
      () => store.updateSettings({ capacity: 4, isOpen: true }),
      { code: "REGISTRATION_FULL" }
    );
    assert.throws(
      () => store.updateSettings({ capacity: 6, isOpen: false }),
      { code: "INVALID_CAPACITY" }
    );
    assert.equal(TEAMS.length, 4);
  } finally {
    store.close();
  }
});

test("capacity cannot be lowered below existing registrations", () => {
  const store = createStore(":memory:");
  try {
    store.updateSettings({ capacity: 8, isOpen: true });
    for (let index = 1; index <= 5; index += 1) {
      store.register({
        telegramId: String(index),
        fullName: `Участник ${index}`,
        username: null
      });
    }

    assert.throws(
      () => store.updateSettings({ capacity: 4, isOpen: false }),
      { code: "CAPACITY_BELOW_REGISTERED" }
    );
    assert.equal(store.getStatus().capacity, 8);
  } finally {
    store.close();
  }
});
