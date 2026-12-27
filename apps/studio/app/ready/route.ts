import { health, probes } from "../status";
export async function GET() {
    return health((await probes()).every((item) => item.ready));
}
