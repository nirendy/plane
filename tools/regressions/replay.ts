import { configureGlobal } from "fast-check";
const seed = Number(process.env.FC_SEED);
if (!Number.isSafeInteger(seed))
  throw Error("Set FC_SEED to the recorded failure seed.");
configureGlobal({ seed, endOnFailure: true });
