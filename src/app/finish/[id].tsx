// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useLocalSearchParams } from 'expo-router'
import FinishScreen from '@/features/finish/FinishScreen'

// Finish: the run is already saved when this screen opens.
export default function Finish() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <FinishScreen runId={String(id)} />
}
