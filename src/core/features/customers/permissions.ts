import { matrix, type Role } from '../roles/matrix'

export const canReadCustomers = (role: Role) => matrix['customers.read'].cells[role] === 'yes'
export const canWriteCustomers = (role: Role) => matrix['customers.write'].cells[role] === 'yes'
