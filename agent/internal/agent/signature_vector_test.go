package agent

import "testing"

// 与主程序 tests/unit/vps.test.ts 共享的固定 HMAC 向量，确保 Go 签名与 Node 验签一致。
func TestStandardWebhookFixedVector(t *testing.T) {
	payload := `{"version":1,"type":"status","providerMessageId":"vps_abc123","status":"bounced"}`
	got := SignStandardWebhook("evt_fixed123", 1700000000, []byte(payload), "shared-webhook-secret")
	const want = "v1,oTHK5Uv4NE2nn7RoUlvVXKllDUmigZJs8ztK+1hi/os="
	if got != want {
		t.Fatalf("signature mismatch:\n got: %s\nwant: %s", got, want)
	}
}
