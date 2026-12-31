import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {pool,ensureProfile} from "./neon.js";
import {bindIdentity, requireUser} from "./identity.js";
test("Identidades Google mantêm o UUID e o saldo sem vínculo por e-mail", {skip:process.env.TEST_NEON_STAGING!=="1"}, async ()=>{
  assert.ok(new URL(process.env.NEON_DATABASE_URL).hostname.startsWith("ep-lucky-breeze-b6x1sfip"));
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const old=randomUUID(), id=randomUUID(), google=randomUUID();
    const email=old+"@example.invalid";
    await ensureProfile({id:old,email},client);
    await client.query("INSERT INTO auth.profile_identity(profile_id,google_subject) VALUES ($1,$2)",[old,google]);
    assert.equal(await bindIdentity(client,{id,email}),null);
    assert.equal(await bindIdentity(client,{id,email,google:"outro"}),null);
    assert.equal((await bindIdentity(client,{id,email,google})).id,old);
    assert.equal((await bindIdentity(client,{id,email,google})).id,old);
    assert.equal(await bindIdentity(client,{id:randomUUID(),email,google}),null);
    assert.equal((await client.query("SELECT 1 FROM credit_ledger WHERE user_id=$1",[old])).rowCount,1);
    const fresh={id:randomUUID(),email:randomUUID()+"@example.invalid"};
    assert.equal((await bindIdentity(client,fresh)).id,fresh.id);
    assert.equal((await bindIdentity(client,fresh)).id,fresh.id);
    assert.equal(await requireUser({headers:{authorization:"Bearer invalid"}}),null);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
