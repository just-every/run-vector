import { Buffer } from 'node:buffer';

const workspace = { gid: '9100', resource_type: 'workspace', name: 'Asana fixture workspace' };

const line = {
  gid: '9101', resource_type: 'team', name: 'Asana fixture team',
  visibility: 'public', organization: workspace, members: [],
};
const members = {
  data: [{
    gid: '9102', resource_type: 'workspace_membership', workspace,
    user: { gid: '9103', resource_type: 'user', name: 'Mina Abbott', email: 'mina.abbott@example.com' },
    is_admin: false, is_guest: false, is_active: true,
  }],
  next_page: null,
};

export const asanaFiles = {
  resources: Buffer.from(JSON.stringify(line) + '\n').toString('base64'),
  projects: Buffer.from('{"data":[],"next_page":null}').toString('base64'),
  memberships: Buffer.from(JSON.stringify(members)).toString('base64'),
};
