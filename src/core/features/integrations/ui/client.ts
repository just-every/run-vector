import {z} from 'zod';
import {fetchJson} from '../../../app/api-client';
const configured=z.object({id:z.string(),name:z.string(),enabled:z.number(),revokedAt:z.string().nullable(),requiresReentry:z.number()});
const sourceSchema=configured.extend({
 sourceId:z.string(),teamId:z.string(),receiver:z.string(),workspaceId:z.string(),webhookRequiresReentry:z.number(),
 lastAcceptedReportAt:z.iso.datetime().nullable(),authenticatedFailureCount:z.number().int().nonnegative(),latestError:z.string().nullable(),
});
export const configSchema=z.object({sources:z.array(sourceSchema),destinations:z.array(configured.extend({url:z.string(),events:z.array(z.string()),teamIds:z.array(z.string()),signingProblem:z.enum(['secret_missing','secret_unreadable']).nullable(),waitingEvents:z.number()})),github:z.array(configured.extend({repository:z.string(),receiver:z.string(),lastReceivedEventAt:z.string().nullable()})),tokens:z.array(z.object({id:z.string(),name:z.string(),scopes:z.string(),createdAt:z.number(),expiresAt:z.number().nullable(),revokedAt:z.number().nullable(),requiresReentry:z.number()})),deliveries:z.array(z.object({id:z.string(),state:z.string(),erased:z.number(),attempts:z.number(),nextAt:z.number(),createdAt:z.number(),event:z.string(),destinationName:z.string(),httpStatus:z.number().nullable(),reason:z.string()})),events:z.array(z.object({id:z.string(),event:z.string(),createdAt:z.string(),enqueuedAt:z.string().nullable(),held:z.number(),erased:z.number()})),outboundConfigured:z.boolean(),outboundSetupAvailable:z.boolean()});
export type Configuration=z.infer<typeof configSchema>;
export const personalTokensSchema=configSchema.pick({tokens:true});
export const secretSchema=z.object({id:z.string().optional(),token:z.string().optional(),secret:z.string().optional(),webhookUrl:z.string().optional(),receiver:z.string().optional(),workspaceId:z.string().optional(),sourceId:z.string().optional(),teamId:z.string().optional()});
export type Secret=z.infer<typeof secretSchema>&{kind?:'source'|'destination'|'github';repository?:string;destinationUrl?:string};
export const send=<S extends z.ZodType>(path:string,schema:S,body:unknown,method='POST')=>fetchJson('/api/settings/integrations'+path,schema,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
export const acknowledged=z.object({}).passthrough();
