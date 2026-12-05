import { Hono } from "hono";
import type { Env } from "./env";
import { getSystemState } from "./lib/system-state";
import setup from "./routes/setup";
import adminAuth from "./routes/admin-auth";
import adminPasskey from "./routes/admin-passkey";
import adminCookies from "./routes/admin-cookies";
import adminUsers from "./routes/admin-users";
import adminTasks from "./routes/admin-tasks";
import userWeb from "./routes/user-web";
import apiV1 from "./routes/api-v1";
import type { AdminVariables } from "./middleware/admin-session";
import type { ApiVariables } from "./middleware/api-token";
import type { UserVariables } from "./middleware/user-session";
import type { WebSessionVariables } from "./middleware/web-session";
import { csrfOrigin } from "./middleware/csrf-origin";

type AppVariables = AdminVariables &
  Partial<ApiVariables> &
  Partial<UserVariables> &
  Partial<WebSessionVariables>;

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.get("/api/system/state", async (c) => {
  const state = await getSystemState(c.env.DB);
  return c.json(state);
});

app.use("/admin/api/*", csrfOrigin);
app.use("/user/api/*", csrfOrigin);

app.route("/", setup);
app.route("/", adminAuth);
app.route("/", adminPasskey);
app.route("/", adminCookies);
app.route("/", adminUsers);
app.route("/", adminTasks);
app.route("/", userWeb);
app.route("/", apiV1);

app.notFound(async (c) => {
  const path = new URL(c.req.url).pathname;
  if (
    path.startsWith("/api/") ||
    path.startsWith("/admin/api/") ||
    path.startsWith("/user/api/") ||
    path.startsWith("/auth/")
  ) {
    return c.json({ error: "not_found" }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.json({ error: "not_found" }, 404);
});

export default app;
