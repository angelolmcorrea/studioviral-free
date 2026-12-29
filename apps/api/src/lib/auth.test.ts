import "../../test/setup.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveDeIp } from "./auth.js";

test("chaveDeIp agrupa IPv6 por /64 e desembrulha IPv4 mapeado", () => {
  assert.equal(chaveDeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(chaveDeIp("2001:0db8:0001:0002::1"), "2001:db8:1:2::/64");
  assert.equal(chaveDeIp("::ffff:10.0.0.1"), "10.0.0.1");
  assert.equal(chaveDeIp("::FFFF:10.0.0.1"), "10.0.0.1");
  assert.equal(chaveDeIp("1.2.3.4"), "1.2.3.4");
  assert.equal(chaveDeIp("::1"), "0:0:0:0::/64");
  assert.equal(chaveDeIp("lixo"), "lixo");
});
