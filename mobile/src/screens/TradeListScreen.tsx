import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  StyleSheet,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StackScreenProps } from '@react-navigation/stack';
import type { RootStackParamList } from '../types/navigation';
import type { Trade, TradeStatus } from '../types/trade';
import { useTradeStore } from '../stores/tradeStore';
import { useAuthStore } from '../stores/authStore';
import { AdminErrorBanner } from '../components/AdminErrorBanner';
import { buildSupportMailto } from '../constants/support';

type Props = StackScreenProps<RootStackParamList, 'TradeList'>;

type TradeTab = 'ALL' | 'ACTIVE' | 'DISPUTED' | 'COMPLETED';

/** `statuses: null` matches every trade. */
const TABS: Array<{ key: TradeTab; label: string; statuses: TradeStatus[] | null }> = [
  { key: 'ALL', label: 'All', statuses: null },
  { key: 'ACTIVE', label: 'Active', statuses: ['FUNDED', 'IN_TRANSIT'] },
  { key: 'DISPUTED', label: 'Disputed', statuses: ['DISPUTED'] },
  { key: 'COMPLETED', label: 'Completed', statuses: ['COMPLETED'] },
];

const STATUS_COLORS: Record<TradeStatus, string> = {
  PENDING: '#F59E0B',
  FUNDED: '#3B82F6',
  IN_TRANSIT: '#14B8A6',
  DELIVERED: '#34D399',
  DISPUTED: '#EF4444',
  COMPLETED: '#34D399',
  REFUNDED: '#6B7280',
};

function TradeCard({ trade, onPress }: { trade: Trade; onPress: () => void }) {
  const statusColor = STATUS_COLORS[trade.status] ?? '#6B7280';
  const shortBuyer = `${trade.buyerAddress.slice(0, 6)}…${trade.buyerAddress.slice(-4)}`;
  const shortSeller = `${trade.sellerAddress.slice(0, 6)}…${trade.sellerAddress.slice(-4)}`;

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      activeOpacity={0.75}
      accessibilityRole="button"
      accessibilityLabel={`Trade ${trade.tradeId.slice(0, 8)}, ${trade.amountUsdc} USDC, status ${trade.status}`}
      accessible
    >
      <View style={styles.cardRow}>
        <Text style={styles.tradeId}>#{trade.tradeId.slice(0, 8)}</Text>
        <View style={[styles.statusBadge, { backgroundColor: `${statusColor}22` }]}>
          <Text style={[styles.statusText, { color: statusColor }]}>{trade.status}</Text>
        </View>
      </View>
      <Text style={styles.amount}>{trade.amountUsdc} USDC</Text>
      <View style={styles.cardRow}>
        <Text style={styles.addressLabel}>Buyer: <Text style={styles.address}>{shortBuyer}</Text></Text>
        <Text style={styles.addressLabel}>Seller: <Text style={styles.address}>{shortSeller}</Text></Text>
      </View>
    </TouchableOpacity>
  );
}

export default function TradeListScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { trades, isLoading, errorView, fetchTrades, clearErrorView } = useTradeStore();
  const { clearAuth, walletAddress } = useAuthStore();
  const [activeTab, setActiveTab] = useState<TradeTab>('ACTIVE');
  // Tracked per tab so a pull on one tab never shows a spinner on another.
  const [refreshingTabs, setRefreshingTabs] = useState<Partial<Record<TradeTab, boolean>>>({});

  // Every trade is loaded once and grouped here, so the badges of all tabs are
  // always counted from the same data as the lists.
  const tradesByTab = useMemo(() => {
    const groups = {} as Record<TradeTab, Trade[]>;
    TABS.forEach(({ key, statuses }) => {
      groups[key] = statuses ? trades.filter((t) => statuses.includes(t.status)) : trades;
    });
    return groups;
  }, [trades]);

  const visibleTrades = tradesByTab[activeTab];
  const isRefreshing = Object.values(refreshingTabs).some(Boolean);

  useEffect(() => {
    void fetchTrades();
  }, [fetchTrades]);

  const onRefresh = useCallback(async () => {
    setRefreshingTabs((prev) => ({ ...prev, [activeTab]: true }));
    await fetchTrades();
    setRefreshingTabs((prev) => ({ ...prev, [activeTab]: false }));
  }, [activeTab, fetchTrades]);

  const handleLogout = async () => {
    await clearAuth();
    navigation.replace('WalletConnect');
  };

  // TradeListScreen only triggers load actions (`fetchTrades`), so a
  // single slot is enough — no dual-slot `lastActionErrorView` here.
  const visibleErrorView = errorView;

  const openSupportMailto = useCallback(() => {
    void Linking.openURL(buildSupportMailto(visibleErrorView, 'trade list'));
  }, [visibleErrorView]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>🌾 Trades</Text>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => navigation.navigate('DriverHome')}
            testID="open-driver"
            accessibilityRole="button"
            accessibilityLabel="Open driver mode"
            style={styles.headerBtn}
          >
            <Text style={styles.createBtnText}>Driver</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => navigation.navigate('Marketplace')}
            testID="open-marketplace"
            accessibilityRole="button"
            accessibilityLabel="Open marketplace"
            style={styles.headerBtn}
          >
            <Text style={styles.createBtnText}>Market</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => navigation.navigate('CreateTrade')}
            accessibilityRole="button"
            accessibilityLabel="Create new trade"
            style={styles.headerBtn}
          >
            <Text style={styles.createBtnText}>+ New</Text>
          </TouchableOpacity>
          {walletAddress ? (
            <TouchableOpacity
              onPress={() => navigation.navigate('Profile', { address: walletAddress, isSelf: true })}
              testID="open-profile"
              accessibilityRole="button"
              accessibilityLabel="Open my profile"
              style={styles.headerBtn}
            >
              <Text style={styles.createBtnText}>Profile</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => navigation.navigate('SecuritySettings')}
            testID="open-security-settings"
            accessibilityRole="button"
            accessibilityLabel="Open security settings"
            style={styles.headerBtn}
          >
            <Text style={styles.createBtnText}>Security</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleLogout}
            accessibilityRole="button"
            accessibilityLabel="Log out"
            style={styles.headerBtn}
          >
            <Text style={styles.logoutText}>Logout</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Status tabs */}
      <View style={styles.filterRow} accessibilityRole="tablist">
        {TABS.map(({ key, label }) => {
          const selected = activeTab === key;
          const count = tradesByTab[key].length;
          return (
            <TouchableOpacity
              key={key}
              style={[styles.filterTab, selected && styles.filterTabActive]}
              onPress={() => setActiveTab(key)}
              accessibilityRole="tab"
              accessibilityLabel={`Filter by ${label}`}
              accessibilityValue={{ text: `${count} ${count === 1 ? 'trade' : 'trades'}` }}
              accessibilityState={{ selected }}
            >
              <Text style={[styles.filterLabel, selected && styles.filterLabelActive]}>{label}</Text>
              <View style={[styles.tabBadge, selected && styles.tabBadgeActive]}>
                <Text
                  style={[styles.tabBadgeText, selected && styles.filterLabelActive]}
                  testID={`trade-tab-count-${key}`}
                >
                  {count}
                </Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Error banner — renders an inline AdminErrorBanner above the
          list using the load slot from the store. */}
      {visibleErrorView ? (
        <View style={styles.bannerWrap}>
          <AdminErrorBanner
            view={visibleErrorView}
            onRetry={() => void fetchTrades()}
            onSignOut={handleLogout}
            onGoBack={clearErrorView}
            onContactSupport={openSupportMailto}
          />
        </View>
      ) : null}

      {/* List */}
      {isLoading && !isRefreshing ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#2d6a2d" />
        </View>
      ) : (
        <FlatList
          key={activeTab}
          data={visibleTrades}
          keyExtractor={(item) => item.tradeId}
          contentContainerStyle={visibleTrades.length === 0 ? styles.emptyContainer : styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshingTabs[activeTab] === true}
              onRefresh={onRefresh}
              tintColor="#2d6a2d"
            />
          }
          renderItem={({ item }) => (
            <TradeCard
              trade={item}
              onPress={() => navigation.navigate('TradeDetail', { tradeId: item.tradeId })}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyIcon}>📦</Text>
              <Text style={styles.emptyTitle}>No trades found</Text>
              <Text style={styles.emptyBody}>
                {activeTab === 'ALL'
                  ? 'You have no trades yet.'
                  : `You have no ${activeTab.toLowerCase()} trades.`}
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
  headerTitle: { fontSize: 20, fontWeight: '700', color: '#1a3a1a' },
  headerActions: { flexDirection: 'row', gap: 16, alignItems: 'center' },
  headerBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  createBtnText: { fontSize: 14, color: '#2d6a2d', fontWeight: '700' },
  logoutText: { fontSize: 14, color: '#2d6a2d', fontWeight: '500' },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e8e0',
    gap: 6,
  },
  filterTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#f0f4f0',
  },
  filterTabActive: { backgroundColor: '#2d6a2d' },
  filterLabel: { fontSize: 13, color: '#4a6a4a', fontWeight: '500' },
  filterLabelActive: { color: '#fff' },
  tabBadge: {
    minWidth: 20,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: '#d0dcd0',
  },
  tabBadgeActive: { backgroundColor: '#ffffff33' },
  tabBadgeText: { fontSize: 11, fontWeight: '700', color: '#1a3a1a' },
  bannerWrap: { paddingHorizontal: 16, paddingTop: 12 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: { padding: 16, gap: 12 },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 },
  emptyState: { alignItems: 'center' },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: '#1a3a1a', marginBottom: 8 },
  emptyBody: { fontSize: 14, color: '#666', textAlign: 'center', lineHeight: 22 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
    gap: 8,
  },
  cardRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tradeId: { fontSize: 13, color: '#888', fontFamily: 'monospace' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12 },
  statusText: { fontSize: 11, fontWeight: '600' },
  amount: { fontSize: 20, fontWeight: '700', color: '#1a3a1a' },
  addressLabel: { fontSize: 12, color: '#888' },
  address: { color: '#2d6a2d', fontFamily: 'monospace' },
});
