import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSessionCredentials } from './useSessionCredentials';

describe('useSessionCredentials', () => {
	it('stores credentials in sessionStorage', () => {
		sessionStorage.clear();
		const { result } = renderHook(() => useSessionCredentials());
		act(() => {
			result.current.update({
				iterableSession: 'session-value',
				xsrfToken: 'xsrf-value',
			});
		});
		expect(sessionStorage.getItem('rll.session')).toContain('session-value');
		expect(result.current.isConfigured).toBe(true);
		act(() => result.current.clear());
		expect(sessionStorage.getItem('rll.session')).toBeNull();
	});
});
