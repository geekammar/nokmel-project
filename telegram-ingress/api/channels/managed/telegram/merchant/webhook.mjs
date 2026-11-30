import { POST } from "../../../../../relay.mjs";

export default { fetch: (request) => POST(request, "/api/channels/managed/telegram/merchant/webhook") };
