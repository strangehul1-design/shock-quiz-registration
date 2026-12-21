import test from "node:test";
import assert from "node:assert/strict";
import { chooseTeam } from "../cloudflare/worker.js";

test("Cloudflare registration chooses randomly only among the least-filled teams", () => {
  const status = {
    teams: [
      { id: "red", count: 8, capacity: 8 },
      { id: "blue", count: 7, capacity: 8 },
      { id: "yellow", count: 7, capacity: 8 },
      { id: "green", count: 6, capacity: 8 }
    ]
  };
  assert.equal(chooseTeam(status, () => 0).id, "green");

  status.teams[3].count = 7;
  assert.equal(chooseTeam(status, () => 1).id, "yellow");
});

test("Cloudflare registration fills four teams evenly to 32 seats and stops", () => {
  const teams = ["red", "blue", "yellow", "green"].map((id) => ({
    id,
    count: 0,
    capacity: 8
  }));
  for (let index = 0; index < 32; index += 1) {
    const team = chooseTeam({ teams }, () => 0);
    assert.ok(team);
    team.count += 1;
  }
  assert.deepEqual(teams.map((team) => team.count), [8, 8, 8, 8]);
  assert.equal(chooseTeam({ teams }, () => 0), null);
});
