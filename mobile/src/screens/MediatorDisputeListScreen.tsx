import { useCallback, useEffect, useState } from 'react';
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
import apiClient from '../api/client';
import { useAuthStore } from '../stores/authStore';

type Props = StackScreenProps<RootStackParamList, 'MediatorDisputeList'>;

interface DisputeSummary {
  id: string;
  tradeId: string;
  reason: string;
  status: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';
  createdAt: string;
  slaDeadlineAt?: string;
  resolvedAt?: string;
  updatedAt?: string;
  commodity?: string;
}

type FilterTab = 'ALL' | 'PENDING' | 'UNDER_REVIEW' | 'RESOLVED';

const FILTER_TABS: { key: FilterTab; label: string; statuses: string }[] = [
  { key: 'ALL', label: 'All', statuses: 'OPEN,UNDER_REVIEW,RESOLVED' },
  { key: 'PENDING', label: 'Pending', statuses: 'OPEN' },
  { key: 'UNDER_REVIEW', label: 'Under Review', statuses: 'UNDER_REVIEW' },
  { key: 'RESOLVED', label: 'Resolved', statuses: 'RESOLVED' },
];

const RESOLVED_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function daysSince(iso: string): number {
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
}

function daysLabel(iso: string): string {
  const d = daysSince(iso);
  if (d === 0) return 'Opened today';
  return d === 1 ? 'Opened 1 day ago' : `Opened ${d} days ago`;
}

function slaColor(deadlineIso?: string): string {
  if (!deadlineIso) return '#888';
  const msLeft = new Date(deadlineIso).getTime() - Date.now();
  if (msLeft < 0) return '#DC2626';
  if (msLeft < 4 * 60 * 60 * 1000) return '#D97706';
  return '#16A34A';
}

function slaLabel(deadlineIso?: string): string {
  if (!deadlineIso) return 'No SLA';
  const msLeft = new Date(deadlineIso).getTime() - Date.now();
  if (msLeft < 0) return 'Overdue';
  const h = Math.floor(msLeft / (60 * 60 * 1000));
  const m = Math.floor((msLeft % (60 * 60 * 1000)) / 60000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

export default function MediatorDisputeListScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { token } = useAuthStore();

  const [disputes, setDisputes] = useState<DisputeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FilterTab>('PENDING');

  const loadDisputes = useCallback(async () => {
    const tab = FILTER_TABS.find((t) => t.key === activeTab) ?? FILTER_TABS[1];
    try {
      const r = await apiClient.get('/mediator/disputes', {
        params: { status: tab.statuses },
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const raw: DisputeSummary[] = r.data.disputes ?? r.data;
      const filtered =
        activeTab === 'RESOLVED'
          ? raw.filter((d) => {
              const ts = d.resolvedAt ?? d.updatedAt;
              if (!ts) return false;
              return Date.now() - new Date(ts).getTime() <= RESOLVED_WINDOW_MS;
            })
          : raw;
      setDisputes(filtered);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load disputes');
    }
  }, [token, activeTab]);

  useEffect(() => {
    setLoading(true);
    loadDisputes().finally(() => setLoading(false));
  }, [loadDisputes]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadDisputes().finally(() => setRefreshing(false));
  }, [loadDisputes]);

  const renderItem = ({ item }: { item: DisputeSummary }) => (
    <TouchableOpacity
      style={styles.card}
      onPress={() => navigation.navigate('MediatorDisputeReview', { disputeId: item.id })}
      activeOpacity={0.8}
    >
      <View style={styles.cardTop}>
        <Text style={styles.disputeId}>#{item.id.slice(0, 10)}…</Text>
        <View
          style={[
            styles.statusBadge,
            item.status === 'UNDER_REVIEW' && styles.badgeReview,
            item.status === 'RESOLVED' && styles.badgeResolved,
          ]}
        >
          <Text style={styles.statusText}>{item.status.replace('_', ' ')}</Text>
        </View>
      </View>
      <Text style={styles.tradeRef}>Trade: {item.tradeId.slice(0, 14)}…</Text>
      {item.commodity ? <Text style={styles.commodity}>{item.commodity}</Text> : null}
      <Text style={styles.reason} numberOfLines={2}>{item.reason}</Text>
      <View style={styles.cardBottom}>
        <Text style={styles.createdAt}>{daysLabel(item.createdAt)}</Text>
        <Text style={[styles.sla, { color: slaColor(item.slaDeadlineAt) }]}>
          ⏱ {slaLabel(item.slaDeadlineAt)}
        </Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Dispute Queue</Text>
        <View style={{ width: 60 }} />
      </View>

      <View style={styles.tabs}>
        {FILTER_TABS.map((tab) => {
          const active = tab.key === activeTab;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
            </TouchableOpacity>
          );
        })}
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
          keyExtractor={(d) => d.id}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>✅</Text>
              <Text style={styles.emptyText}>
                {activeTab === 'ALL'
                  ? 'No disputes'
                  : activeTab === 'PENDING'
                    ? 'No pending disputes'
                    : activeTab === 'UNDER_REVIEW'
                      ? 'No disputes under review'
                      : 'No disputes resolved in the last 30 days'}
              </Text>
            </View>
          }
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
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: '#f0f4f0',
  },
  tabActive: { backgroundColor: '#2d6a2d' },
  tabText: { fontSize: 12, fontWeight: '600', color: '#555' },
  tabTextActive: { color: '#fff' },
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
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  disputeId: { fontSize: 13, color: '#555', fontFamily: 'monospace' },
  statusBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeReview: { backgroundColor: '#FEF3C7' },
  badgeResolved: { backgroundColor: '#DCFCE7' },
  statusText: { fontSize: 11, fontWeight: '700', color: '#333' },
  tradeRef: { fontSize: 12, color: '#888', fontFamily: 'monospace' },
  commodity: { fontSize: 13, color: '#2d6a2d', fontWeight: '600' },
  reason: { fontSize: 14, color: '#333', lineHeight: 20 },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  createdAt: { fontSize: 12, color: '#888' },
  sla: { fontSize: 12, fontWeight: '700' },
  errorBanner: { margin: 16, backgroundColor: '#FEE2E2', padding: 12, borderRadius: 8 },
  errorText: { color: '#DC2626', fontSize: 13 },
  empty: { alignItems: 'center', marginTop: 60, gap: 12 },
  emptyIcon: { fontSize: 48 },
  emptyText: { fontSize: 16, color: '#888' },
});
