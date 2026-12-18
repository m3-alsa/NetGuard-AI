import { expect, it } from "vitest"
import { summary } from "./status"

it("distinguishes connection loss from a worker delay", () => {
  expect(summary(null)).toBe("API unreachable")
  expect(summary({database:"offline", worker:"unknown"})).toBe("Database unavailable")
  expect(summary({database:"online", worker:"offline"})).toBe("Worker overdue")
  expect(summary({database:"online", worker:"waiting"})).toBe("Waiting for worker")
  expect(summary({database:"online", worker:"online"})).toBe("All services online")
})
