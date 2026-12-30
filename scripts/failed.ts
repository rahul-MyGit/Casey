import { OutboxService } from "@casey/queue";
import { config } from "@casey/runtime";
import { openStorage } from "@casey/storage";

const storage = openStorage(config("runner", process.env).DATABASE_URL);
try {
    console.table(await new OutboxService(storage).failures());
} finally {
    await storage.close();
}
