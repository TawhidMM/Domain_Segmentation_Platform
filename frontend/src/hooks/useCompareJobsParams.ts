import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

interface CompareJobsParams {
  experimentIds: string[];
  tokens: string[];
  isValid: boolean;
}

/**
 * Parses the URL-selected experiments and their aligned access tokens.
 */
export function useCompareExperimentParams(): CompareJobsParams {
  const [searchParams] = useSearchParams();

  const idsParam = searchParams.get('ids');
  const tokensParam = searchParams.get('tokens');

  const { experimentIds, tokens, isValid } = useMemo(() => {
    if (!idsParam) {
      return { experimentIds: [], tokens: [], isValid: false };
    }

    const ids = idsParam.split(',').filter(Boolean);
    const parsedTokens = tokensParam?.split(',') ?? [];

    return {
      experimentIds: ids,
      tokens: parsedTokens,
      isValid: ids.length >= 2 && ids.length === parsedTokens.length,
    };
  }, [idsParam, tokensParam]);

  return { experimentIds, tokens, isValid };
}
