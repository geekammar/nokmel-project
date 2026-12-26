import { describe, expect, it, vi } from "vitest";
import { restoreMissingDiscoveryManagerWebhook } from "../../src/modules/channels/discovery-manager-webhook";

vi.mock("../../src/modules/channels/telegram-api", () => ({}));
vi.mock("../../src/modules/channels/managed-bot-config", () => ({}));

const origin = "https://nokmel-rnd02c-staging.onrender.com";
const scope = { mode: "discovery", origin, storeId: undefined, ownerId: undefined,
  ownerTelegramId: undefined, buyerTelegramId: undefined, edgeSecret: undefined } as const;
const manager = { origin, botId: "123456789", username: "example_bot", token: "fixture", secret: "s".repeat(43) };
function fixture(purpose: "storefront" | "merchant") {
  const url = origin + "/api/channels/managed/telegram/" + purpose + "/webhook";
  const port = {
    getMe: vi.fn(async () => ({ id: manager.botId, username: manager.username, canManageBots: true })),
    getWebhookUrl: vi.fn<() => Promise<string>>().mockResolvedValueOnce("").mockResolvedValueOnce("").mockResolvedValue(url),
    setManagerWebhook: vi.fn(async () => {}),
  };
  const probe = vi.fn(async (_url: string, secret: string | null) => secret === manager.secret ? 200 : 404);
  return { port, probe, url };
}
describe.each(["storefront", "merchant"] as const)("Discovery %s manager setup", purpose => {
  it("restores only a missing webhook after ingress checks, then reads back", async () => {
    const {port, probe, url} = fixture(purpose);
    await restoreMissingDiscoveryManagerWebhook(scope, purpose, manager, port, probe);
    expect(probe).toHaveBeenCalledTimes(3);
    expect(port.setManagerWebhook).toHaveBeenCalledExactlyOnceWith({token:manager.token,url,secretToken:manager.secret});
    expect(port.getWebhookUrl).toHaveBeenCalledTimes(3);
  });
  it("does not rewrite the exact existing callback", async () => {
    const {port, probe, url} = fixture(purpose);
    port.getWebhookUrl.mockReset().mockResolvedValue(url);
    await restoreMissingDiscoveryManagerWebhook(scope, purpose, manager, port, probe);
    expect(port.setManagerWebhook).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });
  it("never overwrites foreign callbacks, including one appearing during checks", async () => {
    const {port, probe} = fixture(purpose);
    port.getWebhookUrl.mockReset().mockResolvedValueOnce("https://foreign.example/hook");
    await expect(restoreMissingDiscoveryManagerWebhook(scope,purpose,manager,port,probe)).rejects.toThrow();
    port.getWebhookUrl.mockReset().mockResolvedValueOnce("").mockResolvedValueOnce("https://foreign.example/hook");
    await expect(restoreMissingDiscoveryManagerWebhook(scope,purpose,manager,port,probe)).rejects.toThrow();
    expect(port.setManagerWebhook).not.toHaveBeenCalled();
  });
  it("denies failed ingress or identity mismatch", async () => {
    const {port, probe} = fixture(purpose);
    probe.mockResolvedValue(200);
    await expect(restoreMissingDiscoveryManagerWebhook(scope,purpose,manager,port,probe)).rejects.toThrow();
    port.getMe.mockResolvedValue({id:"999999999",username:manager.username,canManageBots:true});
    await expect(restoreMissingDiscoveryManagerWebhook(scope,purpose,manager,port,probe)).rejects.toThrow();
    expect(port.setManagerWebhook).not.toHaveBeenCalled();
  });
  it("denies non-Discovery mode", async () => {
    const {port, probe} = fixture(purpose);
    await expect(restoreMissingDiscoveryManagerWebhook({...scope,mode:"relay",ownerTelegramId:"123",buyerTelegramId:"456",edgeSecret:"x".repeat(43)},purpose,manager,port,probe)).rejects.toThrow();
    expect(port.getMe).not.toHaveBeenCalled();
  });
});
