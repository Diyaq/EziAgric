/// Issue #1042 — configurable mediator stake.
///
/// Covers:
///   1. Registration with and without the required stake
///   2. Stake returned on deregistration, and withdrawal when never registered
///   3. Slashing: accounting, justification event, bounds and authorization
///   4. Under-staked mediators cannot rule until they top up
#[cfg(test)]
mod mediator_stake_tests {
    use crate::{EscrowContract, EscrowContractClient, TradeStatus};
    use soroban_sdk::testutils::{Address as _, Events as _};
    use soroban_sdk::xdr::{ContractEventBody, ScVal};
    use soroban_sdk::{Address, Env, String, Symbol, TryFromVal, Val, token};

    const STAKE: i128 = 500;

    struct Ctx {
        env: Env,
        contract_id: Address,
        token_id: Address,
        treasury: Address,
        mediator: Address,
    }

    impl Ctx {
        /// Contract requiring `STAKE`, and an unregistered mediator holding 1_000.
        fn new() -> Self {
            let env = Env::default();
            env.mock_all_auths();
            let admin = Address::generate(&env);
            let treasury = Address::generate(&env);
            let mediator = Address::generate(&env);
            let contract_id = env.register(EscrowContract, ());
            let token_id = env
                .register_stellar_asset_contract_v2(admin.clone())
                .address();
            token::StellarAssetClient::new(&env, &token_id).mint(&mediator, &1_000);
            let client = EscrowContractClient::new(&env, &contract_id);
            client.initialize(&admin, &token_id, &treasury, &100_u32, &token_id);
            client.set_mediator_stake_amount(&STAKE);
            Ctx { env, contract_id, token_id, treasury, mediator }
        }

        fn client(&self) -> EscrowContractClient<'_> {
            EscrowContractClient::new(&self.env, &self.contract_id)
        }

        fn balance(&self, address: &Address) -> i128 {
            token::Client::new(&self.env, &self.token_id).balance(address)
        }

        fn register_staked(&self) {
            self.client().deposit_mediator_stake(&self.mediator);
            self.client().add_mediator(&self.mediator);
        }

        fn reason(&self) -> String {
            String::from_str(&self.env, "QmNegligentRuling")
        }

        fn disputed_trade(&self) -> u64 {
            let client = self.client();
            let buyer = Address::generate(&self.env);
            let seller = Address::generate(&self.env);
            token::StellarAssetClient::new(&self.env, &self.token_id).mint(&buyer, &10_000);
            let id = client.create_trade(&buyer, &seller, &10_000, &5000_u32, &5000_u32, &None);
            client.deposit(&id);
            client.initiate_dispute(&id, &buyer, &self.reason());
            id
        }
    }

    // -----------------------------------------------------------------------
    // Registration
    // -----------------------------------------------------------------------

    #[test]
    fn test_registration_locks_stake_in_contract() {
        let ctx = Ctx::new();
        ctx.register_staked();

        assert!(ctx.client().is_mediator(&ctx.mediator));
        assert_eq!(ctx.client().get_mediator_stake(&ctx.mediator), STAKE);
        assert_eq!(ctx.balance(&ctx.contract_id), STAKE);
        assert_eq!(ctx.balance(&ctx.mediator), 1_000 - STAKE);
    }

    #[test]
    #[should_panic(expected = "Mediator stake below required amount")]
    fn test_add_mediator_rejects_unstaked_mediator() {
        let ctx = Ctx::new();
        ctx.client().add_mediator(&ctx.mediator);
    }

    #[test]
    #[should_panic(expected = "Mediator stake below required amount")]
    fn test_set_mediator_rejects_unstaked_mediator() {
        let ctx = Ctx::new();
        ctx.client().set_mediator(&ctx.mediator);
    }

    #[test]
    fn test_zero_stake_amount_disables_requirement() {
        let ctx = Ctx::new();
        ctx.client().set_mediator_stake_amount(&0);
        ctx.client().add_mediator(&ctx.mediator);
        assert!(ctx.client().is_mediator(&ctx.mediator));
    }

    #[test]
    #[should_panic(expected = "mediator_stake_amount must be non-negative")]
    fn test_negative_stake_amount_rejected() {
        Ctx::new().client().set_mediator_stake_amount(&-1);
    }

    #[test]
    #[should_panic]
    fn test_non_admin_cannot_set_stake_amount() {
        let ctx = Ctx::new();
        ctx.client().mock_auths(&[]).set_mediator_stake_amount(&1);
    }

    #[test]
    #[should_panic(expected = "Mediator stake already met")]
    fn test_deposit_rejected_when_stake_already_met() {
        let ctx = Ctx::new();
        ctx.client().deposit_mediator_stake(&ctx.mediator);
        ctx.client().deposit_mediator_stake(&ctx.mediator);
    }

    // -----------------------------------------------------------------------
    // Deregistration
    // -----------------------------------------------------------------------

    #[test]
    fn test_deregistration_returns_stake() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().remove_mediator(&ctx.mediator);

        assert!(!ctx.client().is_mediator(&ctx.mediator));
        assert_eq!(ctx.client().get_mediator_stake(&ctx.mediator), 0);
        assert_eq!(ctx.balance(&ctx.mediator), 1_000);
        assert_eq!(ctx.balance(&ctx.contract_id), 0);
    }

    #[test]
    fn test_deregistration_after_slash_returns_remainder() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().slash_mediator_stake(&ctx.mediator, &200, &ctx.reason());
        ctx.client().remove_mediator(&ctx.mediator);
        assert_eq!(ctx.balance(&ctx.mediator), 800);
    }

    #[test]
    fn test_unregistered_mediator_can_withdraw_stake() {
        let ctx = Ctx::new();
        ctx.client().deposit_mediator_stake(&ctx.mediator);
        ctx.client().withdraw_mediator_stake(&ctx.mediator);
        assert_eq!(ctx.balance(&ctx.mediator), 1_000);
    }

    #[test]
    #[should_panic(expected = "Registered mediators cannot withdraw their stake")]
    fn test_registered_mediator_cannot_withdraw_stake() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().withdraw_mediator_stake(&ctx.mediator);
    }

    /// A refund that cannot be delivered must not block the removal.
    #[test]
    fn test_removal_succeeds_when_refund_fails() {
        let ctx = Ctx::new();
        ctx.register_staked();
        let asset = token::StellarAssetClient::new(&ctx.env, &ctx.token_id);
        // Drain the contract so the refund transfer fails.
        token::Client::new(&ctx.env, &ctx.token_id).transfer(
            &ctx.contract_id,
            &ctx.treasury,
            &STAKE,
        );

        ctx.client().remove_mediator(&ctx.mediator);
        assert!(!ctx.client().is_mediator(&ctx.mediator));
        assert_eq!(ctx.client().get_mediator_stake(&ctx.mediator), STAKE);

        asset.mint(&ctx.contract_id, &STAKE);
        ctx.client().withdraw_mediator_stake(&ctx.mediator);
        assert_eq!(ctx.balance(&ctx.mediator), 1_000);
    }

    // -----------------------------------------------------------------------
    // Slashing
    // -----------------------------------------------------------------------

    #[test]
    fn test_slash_moves_stake_to_treasury_and_emits_justification() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().slash_mediator_stake(&ctx.mediator, &200, &ctx.reason());

        // Read events first: they only cover the latest invocation.
        let all = ctx.env.events().all();
        let event = all.events().last().expect("no events emitted").clone();
        let ContractEventBody::V0(body) = event.body;
        let topic: Val = Symbol::new(&ctx.env, "MSTKSL").to_val();
        assert_eq!(
            body.topics.get(0).unwrap(),
            &ScVal::try_from_val(&ctx.env, &topic).unwrap()
        );
        let ScVal::Map(Some(data)) = body.data else {
            panic!("event data must be a map");
        };
        let reason = ScVal::try_from_val(&ctx.env, &ctx.reason().to_val()).unwrap();
        assert!(data.iter().any(|entry| entry.val == reason));

        assert_eq!(ctx.client().get_mediator_stake(&ctx.mediator), 300);
        assert_eq!(ctx.balance(&ctx.treasury), 200);
        assert_eq!(ctx.balance(&ctx.contract_id), 300);
    }

    #[test]
    #[should_panic(expected = "slash amount exceeds mediator stake")]
    fn test_slash_cannot_exceed_stake() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().slash_mediator_stake(&ctx.mediator, &(STAKE + 1), &ctx.reason());
    }

    #[test]
    #[should_panic(expected = "slash amount must be greater than zero")]
    fn test_slash_rejects_zero_amount() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client().slash_mediator_stake(&ctx.mediator, &0, &ctx.reason());
    }

    #[test]
    #[should_panic(expected = "justification must not be empty")]
    fn test_slash_requires_justification() {
        let ctx = Ctx::new();
        ctx.register_staked();
        let empty = String::from_str(&ctx.env, "");
        ctx.client().slash_mediator_stake(&ctx.mediator, &1, &empty);
    }

    #[test]
    #[should_panic]
    fn test_non_admin_cannot_slash() {
        let ctx = Ctx::new();
        ctx.register_staked();
        ctx.client()
            .mock_auths(&[])
            .slash_mediator_stake(&ctx.mediator, &1, &ctx.reason());
    }

    // -----------------------------------------------------------------------
    // Ruling requires a full stake
    // -----------------------------------------------------------------------

    #[test]
    #[should_panic(expected = "Mediator stake below required amount")]
    fn test_slashed_mediator_cannot_rule() {
        let ctx = Ctx::new();
        ctx.register_staked();
        let trade_id = ctx.disputed_trade();
        ctx.client().slash_mediator_stake(&ctx.mediator, &1, &ctx.reason());
        ctx.client().resolve_dispute(&trade_id, &ctx.mediator, &5_000_u32);
    }

    #[test]
    fn test_mediator_can_rule_after_topping_up_and_stake_is_untouched() {
        let ctx = Ctx::new();
        ctx.register_staked();
        let trade_id = ctx.disputed_trade();
        ctx.client().slash_mediator_stake(&ctx.mediator, &200, &ctx.reason());
        ctx.client().deposit_mediator_stake(&ctx.mediator);
        assert_eq!(ctx.balance(&ctx.mediator), 300);

        ctx.client().resolve_dispute(&trade_id, &ctx.mediator, &5_000_u32);

        assert!(matches!(
            ctx.client().get_trade(&trade_id).status,
            TradeStatus::Completed
        ));
        assert_eq!(
            ctx.balance(&ctx.contract_id),
            STAKE + ctx.client().get_accrued_fees()
        );
    }
}
