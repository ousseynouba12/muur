"use client";

import { createContext, useContext, type ReactNode } from "react";
import { MANUAL_SETTLEMENT_DISABLED, type ManualSettlementView } from "./view";

const ManualSettlementContext = createContext<ManualSettlementView>(MANUAL_SETTLEMENT_DISABLED);

export function ManualSettlementProvider({
	value,
	children,
}: {
	value: ManualSettlementView;
	children: ReactNode;
}) {
	return <ManualSettlementContext.Provider value={value}>{children}</ManualSettlementContext.Provider>;
}

export function useManualSettlement(): ManualSettlementView {
	return useContext(ManualSettlementContext);
}
