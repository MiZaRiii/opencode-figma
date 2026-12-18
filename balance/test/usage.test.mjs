import test from "node:test"
import assert from "node:assert/strict"
import { accountIdentity, badgeColor, parseCodexWindows } from "../src/usage.ts"

const now = 1_800_000_000_000

test("keeps both windows separate and normalizes the reset timestamp", () => {
  assert.deepEqual(parseCodexWindows({
    rate_limit: {
      primary_window: { used_percent: 51, limit_window_seconds: 18_000, reset_at: now / 1000 + 90 },
      secondary_window: { used_percent: 100, limit_window_seconds: 604_800, reset_at: now + 300_000 },
    },
  }, now), {
    "5h": { percent: 49, resetAt: now + 90_000 },
    week: { percent: 0, resetAt: now + 300_000 },
  })
})

test("uses explicit duration instead of claiming an unsupported window is 5h", () => {
  assert.deepEqual(parseCodexWindows({
    rate_limit: {
      primary_window: { used_percent: 25, limit_window_seconds: 604_800, reset_after_seconds: 35 },
      secondary_window: { used_percent: 75, limit_window_seconds: 86_400 },
    },
  }, now), { "5h": null, week: { percent: 75, resetAt: now + 35_000 } })
})

test("missing and invalid values are not shown as zero percent", () => {
  assert.deepEqual(parseCodexWindows({
    rate_limit: {
      primary_window: { used_percent: 101 },
      secondary_window: { reset_at: now + 1000 },
    },
  }, now), { "5h": null, week: null })
  assert.deepEqual(parseCodexWindows({ rate_limit: { weekly: { used_percent: 0 } } }, now), {
    "5h": null, week: { percent: 100, resetAt: null },
  })
})

test("profile name and validated color are preferred, email is not used as an initial", () => {
  assert.deepEqual(accountIdentity({ profile: { name: "Тестер", accent_color: "#123abc" }, plan_type: "plus" }, "OpenAI"), {
    label: "Тестер", initial: "Т", accent: "#123abc", plan: "Plus",
  })
  assert.deepEqual(accountIdentity({ email: "test@example.com", accent_color: "url(invalid)" }, "ChatGPT"), {
    label: "t***t@example.com", initial: null, accent: null, plan: "",
  })
  assert.equal(accountIdentity({}, "Codex CLI").initial, null)
  assert.equal(badgeColor("some-stable-id"), badgeColor("some-stable-id"))
})

test("shows the first and last characters of the email, without using the rest of the address as a label", () => {
  const identity = accountIdentity({ email: "tester1@example.com", profile: { name: "Тестер" } }, "OpenAI")
  assert.equal(identity.label, "t***1@example.com")
  assert.equal(identity.initial, "Т")
  assert.equal(accountIdentity({}, "tester1@example.com").label, "t***1@example.com")
  assert.equal(accountIdentity({}, "t***1@example.com").label, "t***1@example.com")
  assert.equal(accountIdentity({}, "a***@example.com").label, "a***@example.com")
  assert.equal(accountIdentity({}, "a@example.com").label, "a***@example.com")
  assert.equal(accountIdentity({}, "OpenAI").label, "ChatGPT")
})
