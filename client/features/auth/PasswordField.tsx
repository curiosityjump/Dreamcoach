import { useState, type InputHTMLAttributes } from 'react';
import { TextInput } from '@/components/ui';

/** A password box with a Show / Hide button, so a mistyped password can be checked before sending. */
export function PasswordField(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <div className="pw-field">
      <TextInput {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="pw-toggle" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown((s) => !s)}>{shown ? 'Hide' : 'Show'}</button>
    </div>
  );
}
