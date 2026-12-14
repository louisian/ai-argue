import { gateway } from "./server";
const remote = process.env.ARGUE_ORIGIN;
if (process.env.NODE_ENV === "production" && !remote)
  throw Error("ARGUE_ORIGIN required");
const port = Number(process.env.PORT ?? 8787);
gateway(remote).http.listen(port, remote ? "0.0.0.0" : "127.0.0.1", () =>
  console.log("AI Argue listening on", port),
);
