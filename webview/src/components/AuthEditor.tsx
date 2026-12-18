import React from 'react';
import { AuthConfig, AuthType } from '../../../src/shared/types';

interface AuthEditorProps {
  auth: AuthConfig;
  onChange: (auth: AuthConfig) => void;
  allowInherit?: boolean;
  inheritedAuth?: AuthConfig;
  inheritLabel?: string;
}

export const AuthEditor: React.FC<AuthEditorProps> = ({
  auth,
  onChange,
  allowInherit = true,
  inheritedAuth,
  inheritLabel = 'Inherit auth from parent',
}) => {
  const [showBearer, setShowBearer] = React.useState(false);
  const [showPassword, setShowPassword] = React.useState(false);
  const [showApiKey, setShowApiKey] = React.useState(false);

  const isPureTemplate = (val: string): boolean => /^\s*\{\{[^{}]+\}\}\s*$/.test(val);

  const bearerVal = auth.bearer?.token ?? '';
  const apiKeyVal = auth.apikey?.value ?? '';

  return (
    <div className="lp-form-grid">
      <label>Auth Type</label>
      <select
        value={auth.type}
        onChange={(e) => {
          const type = e.target.value as AuthType;
          onChange({
            type,
            bearer: type === 'bearer' ? auth.bearer ?? { token: '' } : undefined,
            basic:
              type === 'basic'
                ? auth.basic ?? { username: '', password: '' }
                : undefined,
            apikey:
              type === 'apikey'
                ? auth.apikey ?? { key: 'X-API-Key', value: '', in: 'header' }
                : undefined,
          });
        }}
      >
        <option value="none">No Auth</option>
        {allowInherit && <option value="inherit">{inheritLabel}</option>}
        <option value="bearer">Bearer Token</option>
        <option value="basic">Basic Auth</option>
        <option value="apikey">API Key</option>
      </select>

      {auth.type === 'inherit' && (
        <>
          <span />
          <div style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>
            {inheritedAuth && inheritedAuth.type !== 'none'
              ? `Inheriting "${inheritedAuth.type}" auth from parent collection/folder.`
              : 'No parent auth configured (will send without auth).'}
          </div>
        </>
      )}

      {auth.type === 'bearer' && (
        <>
          <label>Token</label>
          <div className="lp-secret-field">
            <input
              type={!showBearer && bearerVal && !isPureTemplate(bearerVal) ? 'password' : 'text'}
              value={bearerVal}
              placeholder="Bearer token or {{authToken}}"
              onChange={(e) =>
                onChange({ type: 'bearer', bearer: { token: e.target.value } })
              }
            />
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: '3px 7px' }}
              onClick={() => setShowBearer((v) => !v)}
            >
              {showBearer ? 'Hide' : 'Show'}
            </button>
          </div>
        </>
      )}

      {auth.type === 'basic' && (
        <>
          <label>Username</label>
          <input
            type="text"
            value={auth.basic?.username ?? ''}
            onChange={(e) =>
              onChange({
                type: 'basic',
                basic: {
                  username: e.target.value,
                  password: auth.basic?.password ?? '',
                },
              })
            }
          />
          <label>Password</label>
          <div className="lp-secret-field">
            <input
              type={showPassword ? 'text' : 'password'}
              value={auth.basic?.password ?? ''}
              onChange={(e) =>
                onChange({
                  type: 'basic',
                  basic: {
                    username: auth.basic?.username ?? '',
                    password: e.target.value,
                  },
                })
              }
            />
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: '3px 7px' }}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </>
      )}

      {auth.type === 'apikey' && (
        <>
          <label>Key</label>
          <input
            type="text"
            value={auth.apikey?.key ?? ''}
            placeholder="X-API-Key"
            onChange={(e) =>
              onChange({
                type: 'apikey',
                apikey: {
                  key: e.target.value,
                  value: auth.apikey?.value ?? '',
                  in: auth.apikey?.in ?? 'header',
                },
              })
            }
          />
          <label>Value</label>
          <div className="lp-secret-field">
            <input
              type={!showApiKey && apiKeyVal && !isPureTemplate(apiKeyVal) ? 'password' : 'text'}
              value={apiKeyVal}
              placeholder="{{apiKey}}"
              onChange={(e) =>
                onChange({
                  type: 'apikey',
                  apikey: {
                    key: auth.apikey?.key ?? '',
                    value: e.target.value,
                    in: auth.apikey?.in ?? 'header',
                  },
                })
              }
            />
            <button
              type="button"
              className="ghost"
              style={{ fontSize: 11, padding: '3px 7px' }}
              onClick={() => setShowApiKey((v) => !v)}
            >
              {showApiKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <label>Add to</label>
          <select
            value={auth.apikey?.in ?? 'header'}
            onChange={(e) =>
              onChange({
                type: 'apikey',
                apikey: {
                  key: auth.apikey?.key ?? '',
                  value: auth.apikey?.value ?? '',
                  in: e.target.value === 'query' ? 'query' : 'header',
                },
              })
            }
          >
            <option value="header">Header</option>
            <option value="query">Query Params</option>
          </select>
        </>
      )}
    </div>
  );
};
