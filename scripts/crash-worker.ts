import { createTransport, OutboxService } from "@casey/queue";
import { openStorage } from "@casey/storage";

const { TEST_DATABASE, TEST_REDIS, TEST_QUEUE } = process.env;
if (!TEST_DATABASE || !TEST_REDIS || !TEST_QUEUE?.startsWith("events_"))
    throw new Error("Missing isolated worker fixture");
const storage = openStorage(TEST_DATABASE);
createTransport(TEST_REDIS, new OutboxService(storage), () => new Promise(() => {}), TEST_QUEUE);
