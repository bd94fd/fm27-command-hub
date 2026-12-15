import type { TransferActionVerdict } from '../../utils/transferAudit';
import { getStatusBadgeClass, getTransferVerdictTone } from '../../design/statusTokens';

export function verdictBadgeClass(verdict: TransferActionVerdict): string {
  return getStatusBadgeClass(getTransferVerdictTone(verdict));
}
