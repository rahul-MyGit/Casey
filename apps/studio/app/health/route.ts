import { health } from "../status";
export function GET() {
    return health(true);
}
