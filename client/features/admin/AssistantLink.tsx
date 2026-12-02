import { Link } from 'react-router';
import { IconSparkle } from '@/components/icons';
import { useAssistantStatus } from '@/api/adminAssistantHooks';

/** "Admin assistant" from People and Orgs: Admin view only, and only when the server has the AI service set up. */
export function AssistantLink() {
  const status = useAssistantStatus();
  if (!status.data?.available) return null;
  return <Link to="/admin/assistant" className="btn btn-secondary" data-testid="assistant-link"><IconSparkle /> Admin assistant</Link>;
}
