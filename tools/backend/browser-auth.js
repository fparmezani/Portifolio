import { createAuthClient } from "better-auth/client";
import { emailOTPClient, jwtClient } from "better-auth/client/plugins";

const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const endpoint = local ? "ep-lucky-breeze-b6x1sfip" : "ep-weathered-lab-b6sa5k19";
const baseURL = "https://" + endpoint + ".neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth";
const verifier = "neon_auth_session_verifier";

export const auth = createAuthClient({
  baseURL,
  plugins: [emailOTPClient(), jwtClient()],
  fetchOptions: {
    credentials: "include",
    onRequest(ctx) {
      const url = new URL(ctx.url);
      const code = new URL(location.href).searchParams.get(verifier);
      if (code && url.href.split("?")[0] === baseURL + "/get-session") {
        url.searchParams.set(verifier, code);
        return { ...ctx, url };
      }
    },
    onSuccess({ response, data }) {
      if (!data?.session) return;
      const jwt = response.headers.get("set-auth-jwt");
      if (jwt) data.session.token = jwt;
      const page = new URL(location.href);
      if (page.searchParams.has(verifier)) {
        page.searchParams.delete(verifier);
        history.replaceState(history.state, "", page);
      }
    },
  },
});
