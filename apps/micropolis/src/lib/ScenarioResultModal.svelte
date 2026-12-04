<script lang="ts">
	import { micropolisReactive } from '$lib/MicropolisReactive.svelte';

	const result = $derived(micropolisReactive.scenarioResult);

	// Text lifted verbatim from the classic game
	// (documentation/openlaszlo/resources/data/strings_en-US.xml, notice_47/48).
	const WON_TITLE = "YOU'RE A WINNER!";
	const WON_BODY =
		'Your mayorial skill and city planning expertise have earned you the KEY TO THE CITY. Local residents will erect monuments to your glory and name their first-born children after you. Why not run for governor?';
	const LOST_TITLE = 'IMPEACHMENT NOTICE!';
	const LOST_BODY =
		"The entire population of this city has finally had enough of your inept planning and incompetent management. An angry mob - led by your mother - has been spotted in the vicinity of city hall.\n\nYou should seriously consider taking an extended vacation - NOW. (Or read the manual and try again.)";

	function close() {
		micropolisReactive.clearScenarioResult();
	}
</script>

{#if result}
	<div class="mp-backdrop result-backdrop" role="presentation" onclick={close}></div>
	<div
		class="mp-window result-modal"
		class:won={result.won}
		class:lost={!result.won}
		role="dialog"
		aria-labelledby="scenario-result-title"
		aria-modal="true"
	>
		<header class="mp-window-header result-header">
			<h2 id="scenario-result-title">{result.won ? WON_TITLE : LOST_TITLE}</h2>
			<button type="button" class="mp-window-close" onclick={close} aria-label="Close">×</button>
		</header>

		<div class="mp-window-body result-body">
			<p class="result-description">{result.won ? WON_BODY : LOST_BODY}</p>
			<button type="button" class="mp-button result-close" onclick={close}>Close</button>
		</div>
	</div>
{/if}

<style>
	.result-backdrop {
		z-index: 45;
	}

	.result-modal {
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

	.result-header {
		padding: 0.5rem 0.6rem;
	}

	.result-modal.won .result-header {
		background: var(--mp-money, #2a7a2a);
		color: #fff;
	}

	.result-modal.lost .result-header {
		background: var(--mp-danger, #8a1f1f);
		color: #fff;
	}

	.result-body {
		overflow: auto;
		padding: 0.75rem 1rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.result-description {
		margin: 0;
		white-space: pre-line;
		line-height: 1.4;
	}

	.result-close {
		align-self: flex-end;
		padding: 0.4rem 1rem;
		font-weight: 700;
	}
</style>
