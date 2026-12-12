import { validateArchiveInventory,validateArchiveAttachments } from '../../src/core/features/data/archive-inventory.mjs';
import { withLocalDataProxy } from './local-data-proxy.mjs';
try {
 const result=await withLocalDataProxy(process.cwd(),async ({DB,FILES})=>{
  const schemaTables=await validateArchiveInventory(DB),liveAttachments=await validateArchiveAttachments(DB,FILES);
  return {schemaTables,liveAttachments};
 });
 console.log(JSON.stringify(result));
} catch(error){console.error(['unclassified_table','unclassified_column','missing_table','attachment_reference'].includes(error.message)?error.message:'archive_preflight_failed');process.exitCode=1;}
