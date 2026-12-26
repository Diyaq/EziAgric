/// Issue #1053 — on-chain evidence content hash verification.
///
/// Covers:
///   1. CID and content hash are both stored
///   2. `verify_evidence` accepts a recorded hash and rejects any other
///   3. Every submission on a trade can be verified, not only the latest
///   4. Evidence stored before content hashes existed stays readable
#[cfg(test)]
mod evidence_hash_tests {
    use crate::{DataKey, EscrowContract, EscrowContractClient, EvidenceRecordV0};
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{Address, BytesN, Env, String, Vec, token};

    fn setup(env: &Env) -> (EscrowContractClient<'_>, Address, u64) {
        env.mock_all_auths();
        let client = EscrowContractClient::new(env, &env.register(EscrowContract, ()));
        let admin = Address::generate(env);
        let buyer = Address::generate(env);
        let seller = Address::generate(env);
        let treasury = Address::generate(env);
        let token_id = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        client.initialize(&admin, &token_id, &treasury, &100_u32, &token_id);
        token::StellarAssetClient::new(env, &token_id).mint(&buyer, &1_000);

        let trade_id = client.create_trade(&buyer, &seller, &1_000, &5000_u32, &5000_u32, &None);
        client.deposit(&trade_id);
        client.initiate_dispute(&trade_id, &buyer, &String::from_str(env, "QmReason"));
        (client, buyer, trade_id)
    }

    fn hash(env: &Env, byte: u8) -> BytesN<32> {
        BytesN::from_array(env, &[byte; 32])
    }

    #[test]
    fn test_cid_and_content_hash_are_stored() {
        let env = Env::default();
        let (client, buyer, trade_id) = setup(&env);
        let cid = String::from_str(&env, "QmVideo");

        client.submit_evidence(&trade_id, &buyer, &cid, &hash(&env, 1), &String::from_str(&env, ""));

        let record = client.get_evidence_list(&trade_id).get(0).unwrap();
        assert_eq!(record.ipfs_hash, cid);
        assert_eq!(record.content_hash, Some(hash(&env, 1)));
    }

    #[test]
    fn test_verify_evidence_detects_hash_mismatch() {
        let env = Env::default();
        let (client, buyer, trade_id) = setup(&env);
        let desc = String::from_str(&env, "");
        assert!(!client.verify_evidence(&trade_id, &hash(&env, 1)));

        client.submit_evidence(&trade_id, &buyer, &String::from_str(&env, "QmA"), &hash(&env, 1), &desc);
        client.submit_evidence(&trade_id, &buyer, &String::from_str(&env, "QmB"), &hash(&env, 2), &desc);

        assert!(client.verify_evidence(&trade_id, &hash(&env, 1)));
        assert!(client.verify_evidence(&trade_id, &hash(&env, 2)));
        assert!(!client.verify_evidence(&trade_id, &hash(&env, 3)));
        assert!(!client.verify_evidence(&(trade_id + 1), &hash(&env, 1)));
    }

    #[test]
    fn test_pre_hash_evidence_is_readable_and_carried_over() {
        let env = Env::default();
        let (client, buyer, trade_id) = setup(&env);
        let old_cid = String::from_str(&env, "QmOld");
        let mut legacy = Vec::new(&env);
        legacy.push_back(EvidenceRecordV0 {
            submitter: buyer.clone(),
            ipfs_hash: old_cid.clone(),
            description_hash: String::from_str(&env, "old"),
            submitted_at: 42,
        });
        env.as_contract(&client.address, || {
            env.storage()
                .persistent()
                .set(&DataKey::EvidenceList(trade_id), &legacy);
        });

        let record = client.get_evidence_list(&trade_id).get(0).unwrap();
        assert_eq!(record.ipfs_hash, old_cid);
        assert_eq!(record.content_hash, None);

        client.submit_evidence(
            &trade_id,
            &buyer,
            &String::from_str(&env, "QmNew"),
            &hash(&env, 1),
            &String::from_str(&env, ""),
        );

        let list = client.get_evidence_list(&trade_id);
        assert_eq!(list.len(), 2);
        assert_eq!(list.get(0).unwrap().ipfs_hash, old_cid);
        assert!(client.verify_evidence(&trade_id, &hash(&env, 1)));
    }
}
