import { sendLeadershipDigests, type LeadershipDependencies } from '../features/leadership-digests/scheduled';
import {reconcileRuleDeliveries} from '../features/automation-rules/failures';
import {evaluateRules} from '../features/automation-rules/evaluation';
import {advanceSlas} from '../features/slas/service';
import {processSubscriptionQueue} from '../features/subscriptions/process';
import { runReportExports } from '../features/report-exports/scheduled';
import { captureDailyReports } from "../features/project-report/capture";
import { maintainCycleSchedules } from "../features/cycle-schedule/service";
import { deliverFollowups } from '../features/notification-followups/service';
import { sendDueReminders } from "../features/due-reminders/service";
import { closeEndedCycles } from "../features/cycle-closure/service";
import { configureNotifications } from "../features/notifications/context";
import { drainNotificationDigests } from "../features/notifications/digests";
import { drainNotificationMail } from "../features/notifications/mail";
import { dispatchWebhooks } from "../features/integrations/outbound";
import { returnDueIntake } from "../features/intake-return/service";
import { processFileRemovals } from "../features/file-removal/service";
import { runHousekeeping } from "../features/housekeeping/service";
import { settleInterruptedEmailIntake } from '../features/email-intake/recovery';
import type { WorkerBindings } from "./server";
/** Export shared by the emitted Worker and the scheduled public-door tests. */
export async function scheduled(
  event: Pick<ScheduledController, "scheduledTime">,
  env: WorkerBindings,
  leadershipDependencies?: LeadershipDependencies,
) {
  const now = new Date(event.scheduledTime);
  configureNotifications(env.DB,env);
  await captureDailyReports(env, now);
  await maintainCycleSchedules(env, now);
  await Promise.all([
    closeEndedCycles(env, now),
    sendDueReminders(env, now),
    advanceSlas(env, now),
    deliverFollowups(env, now),
    processFileRemovals(env),
    returnDueIntake(env, now),
    runHousekeeping(env, now),
    settleInterruptedEmailIntake(env, now),
  ]);
  await evaluateRules(env,now);
  const subscriptions = await processSubscriptionQueue(env);
  // Route notifications after scheduled Inbox producers finish, including SQL automation.
  await drainNotificationMail(env, { scheduled: true, now });
  await drainNotificationDigests(env, { now });
  // Processing five events for each of 25 subscribers can spend nearly half
  // the 1,000-query budget. Keep room for both queues and the jobs below.
  const busy = subscriptions > 25;
  const leadership = await sendLeadershipDigests(env, now, leadershipDependencies, busy);
  const webhookLimit = busy ? 4 : (leadership || subscriptions) ? 5 : 20;
  await dispatchWebhooks(env, webhookLimit);
  await reconcileRuleDeliveries(env,now);
  await runReportExports(env, now);
}
