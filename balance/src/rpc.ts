import { Rpc } from "@opencode/plugin/rpc"

const string = { type: "string" } as const
const number = { type: "number" } as const
const boolean = { type: "boolean" } as const
const nullableString = { type: ["string", "null"] } as const
const limit = {
  type: ["object", "null"],
  properties: { percent: number, resetAt: { type: ["number", "null"] } },
  required: ["percent", "resetAt"],
  additionalProperties: false,
} as const

export const Balance = Rpc.define({
  id: "balance",
  methods: {
    get: {
      input: {
        type: "object",
        properties: { fresh: boolean },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          updatedAt: number,
          rateText: string,
          error: string,
          api: {
            type: ["object", "null"],
            properties: { valueText: string, valueSub: string, available: boolean },
            required: ["valueText", "valueSub", "available"],
            additionalProperties: false,
          },
          accounts: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: string,
                label: string,
                initial: nullableString,
                accent: nullableString,
                plan: string,
                available: boolean,
                switchable: boolean,
                limits: {
                  type: "object",
                  properties: { "5h": limit, week: limit },
                  required: ["5h", "week"],
                  additionalProperties: false,
                },
              },
              required: ["id", "label", "initial", "accent", "plan", "available", "switchable", "limits"],
              additionalProperties: false,
            },
          },
          activeAccountId: nullableString,
        },
        required: ["updatedAt", "rateText", "error", "api", "accounts", "activeAccountId"],
        additionalProperties: false,
      },
    },
    activateAccount: {
      input: {
        type: "object",
        properties: {
          accountId: { type: "string", minLength: 1, maxLength: 256 },
          sessionID: { type: "string", minLength: 5, maxLength: 128 },
        },
        required: ["accountId"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { activeAccountId: string },
        required: ["activeAccountId"],
        additionalProperties: false,
      },
      errors: {
        unavailable: { type: "object", additionalProperties: false },
        busy: { type: "object", additionalProperties: false },
        unconfirmed: { type: "object", additionalProperties: false },
      },
    },
  },
  events: {
    changed: { schema: { type: "object", additionalProperties: false } },
  },
})
