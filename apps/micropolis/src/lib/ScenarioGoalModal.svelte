<script lang="ts">
	import { micropolisReactive } from '$lib/MicropolisReactive.svelte';

	const scenario = $derived(micropolisReactive.activeScenario);
	const open = $derived(micropolisReactive.scenarioGoalOpen && scenario !== null);

	function close() {
		micropolisReactive.closeScenarioGoal();
	}
</script>

{#if open && scenario}
	<div class="mp-backdrop goal-backdrop" role="presentation" onclick={close}></div>
	<div class="mp-window goal-modal" role="dialog" aria-labelledby="scenario-goal-title" aria-modal="true">
		<header class="mp-window-header goal-header">
			<h2 id="scenario-goal-title">{scenario.goalTitle}</h2>
			<button type="button" class="mp-window-close" onclick={close} aria-label="Close">×</button>
		</header>

		<div class="mp-window-body goal-body">
			<p class="goal-description">{scenario.goalDescription}</p>
			<button type="button" class="mp-button goal-start" onclick={close}>Let's go!</button>
		</div>
	</div>
{/if}

<style>
	.goal-backdrop {
		z-index: 45;
	}

	.goal-modal {
		position: fixed;
		z-index: 46;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: min(24rem, 92vw);
		max-height: min(80vh, 30rem);
		display: flex;
		flex-direction: column;
		font-size: 0.82rem;
	}

	.goal-header {
		padding: 0.5rem 0.6rem;
	}

	.goal-body {
		overflow: auto;
		padding: 0.75rem 1rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.goal-description {
		margin: 0;
		white-space: pre-line;
		line-height: 1.4;
	}

	.goal-start {
		align-self: flex-end;
		padding: 0.4rem 1rem;
		font-weight: 700;
	}
</style>
