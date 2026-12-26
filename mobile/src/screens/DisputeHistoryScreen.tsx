import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import { useAuthStore } from '../stores/authStore';
import EmptyState from '../components/EmptyState';
import {
  disputeOutcomeLabel,
  getDisputeHistory,
  type DisputeHistoryItem,
  type DisputeRole,
} from '../services/disputeService';

type Props = StackScreenProps<RootStackParamList, 'DisputeHistory'>;

const ROLE_LABELS: Record<DisputeRole, string> = {
  BUYER: 'Buyer',
  SELLER: 'Seller',
  MEDIATOR: 'Mediator',
};

const OUTCOME_COLORS: Record<string, string> = {
  Won: '#16A34A',
  Lost: '#DC2626',
  Partial: '#D97706',
};

function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 14)}…` : id;
}

export default function DisputeHistoryScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { token } = useAuthStore();
  const authHeader = useMemo<Record<string, string>>(
    () => (token ? { Authorization: `Bearer ${token}` } : {}),
    [token],
  );

  const [disputes, setDisputes] = useState<DisputeHistoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the latest request may update the list (e.g. refresh during load-more).
  const latestRequest = useRef(0);

  const loadPage = useCallback(
    async (nextPage: number) => {
      const request = ++latestRequest.current;
      try {
        const result = await getDisputeHistory(nextPage, authHeader);
        if (request !== latestRequest.current) return;
        setDisputes((prev) => {
          if (nextPage === 1) return result.items;
          // A dispute opened since the last page shifts rows, so skip repeats.
          const seen = new Set(prev.map((d) => d.id));
          return [...prev, ...result.items.filter((d) => !seen.has(d.id))];
        });
        setPage(nextPage);
        setTotalPages(result.pagination.totalPages);
        setError(null);
      } catch (e) {
        if (request !== latestRequest.current) return;
        setError(e instanceof Error ? e.message : 'Failed to load dispute history');
      }
    },
    [authHeader],
  );

  useEffect(() => {
    setLoading(true);
    loadPage(1).finally(() => setLoading(false));
  }, [loadPage]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadPage(1).finally(() => setRefreshing(false));
  }, [loadPage]);

  const onEndReached = useCallback(() => {
    if (loading || refreshing || loadingMore || error || page >= totalPages) return;
    setLoadingMore(true);
    loadPage(page + 1).finally(() => setLoadingMore(false));
  }, [error, loadPage, loading, loadingMore, page, refreshing, totalPages]);

  const renderItem = ({ item }: { item: DisputeHistoryItem }) => {
    const outcome = disputeOutcomeLabel(item);
    const commodity = item.commodity || 'Commodity not recorded';
    const date = new Date(item.resolvedAt ?? item.createdAt).toLocaleDateString();

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => navigation.navigate('DisputeDetail', { id: String(item.id) })}
        activeOpacity={0.8}
        testID={`dispute-history-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={`Dispute on trade ${item.tradeId}, ${commodity}, ${outcome}, ${date}`}
      >
        <View style={styles.cardRow}>
          <Text style={styles.tradeId}>Trade: {shortId(item.tradeId)}</Text>
          <Text style={[styles.outcome, { color: OUTCOME_COLORS[outcome] ?? '#555' }]}>
            {outcome}
          </Text>
        </View>
        <Text style={styles.commodity}>{commodity}</Text>
        <View style={styles.cardRow}>
          <Text style={styles.meta}>{ROLE_LABELS[item.role]}</Text>
          <Text style={styles.meta}>
            {item.resolvedAt ? 'Resolved' : 'Opened'} {date}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Dispute History</Text>
        <View style={{ width: 60 }} />
      </View>

      {loading && <ActivityIndicator color="#2d6a2d" size="large" style={{ marginTop: 40 }} />}

      {error && !loading && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {!loading && (
        <FlatList
          data={disputes}
          keyExtractor={(d) => String(d.id)}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={error ? null : <EmptyState message="You have no disputes." />}
          ListFooterComponent={loadingMore ? <ActivityIndicator color="#2d6a2d" /> : null}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f0f4f0' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
  },
  backText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500', width: 60 },
  headerTitle: { fontSize: 18, fontWeight: '700', color: '#1a3a1a' },
  list: { padding: 16, gap: 12 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  cardRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tradeId: { fontSize: 13, color: '#555', fontFamily: 'monospace' },
  outcome: { fontSize: 13, fontWeight: '700' },
  commodity: { fontSize: 14, color: '#2d6a2d', fontWeight: '600' },
  meta: { fontSize: 12, color: '#888' },
  errorBanner: { margin: 16, backgroundColor: '#FEE2E2', padding: 12, borderRadius: 8 },
  errorText: { color: '#DC2626', fontSize: 13 },
});
