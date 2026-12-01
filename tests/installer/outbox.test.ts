import {env} from 'cloudflare:workers'
import {applyD1Migrations} from 'cloudflare:test'
import {beforeEach,expect,inject,it} from 'vitest'
import {bindings} from '../worker/base-auth-fixture'
import {bootstrapWorkspace} from '../../src/core/features/bootstrap/repository'
import {createD1DevelopmentOutbox} from '../../vendor/base/mail/src/development/index.mjs'
beforeEach(async()=>{await applyD1Migrations(env.DB,inject('migrations'));await bootstrapWorkspace(env.DB,bindings);for(const table of ['oa_sessions','oa_tokens','rer_mail_development_outbox','oa_limits','access_rate_limits'])await env.DB.prepare(`DELETE FROM ${table}`).run()})

it('[NOTIFY-006 BASE-DATA-003] erasure prevents a late notification capture from restoring recipient or actor data',async()=>{
 const {collaborationFixture}=await import('../worker/collaboration-fixture'),{drainNotificationMail}=await import('../../src/core/features/notifications/mail')
 const f=await collaborationFixture();await f.pending({title:'Private erased recipient'});await drainNotificationMail(bindings)
 const before=(await env.DB.prepare("SELECT message FROM rer_mail_development_outbox WHERE json_extract(message,'$.deliveryId') IN(SELECT id FROM notification_deliveries WHERE recipient_id=?)").bind(f.bob).first<{message:string}>())!
 expect(before).not.toBeNull();const message=JSON.parse(before.message)
 expect((await f.call('/settings/operators/'+f.bob,'DELETE')).status).toBe(200)
 await createD1DevelopmentOutbox({db:env.DB}).put(message)
 expect(await env.DB.prepare("SELECT count(*) n FROM rer_mail_development_outbox WHERE json_extract(message,'$.deliveryId')=?").bind(message.deliveryId).first('n')).toBe(0)
 expect(await env.DB.prepare('SELECT count(*) n FROM notification_deliveries WHERE id=?').bind(message.deliveryId).first('n')).toBe(0)
});
