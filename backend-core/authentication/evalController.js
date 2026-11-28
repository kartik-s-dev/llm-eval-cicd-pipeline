import { requireSupabaseAdmin } from '../config/config.js';
import {
  executeInference,
  calculateEvaluationMetrics,
  judgeFaithfulness
} from '../utils/evalEngine.js';

export async function runSuiteOrchestrator(req, res) {
  try {
    const { prompt, modelConfig, groundTruth, pipeline, dryRun } = req.body || {};

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({
        success: false,
        error: 'Prompt is required for evaluation execution.'
      });
    }

    const selectedModel = modelConfig?.model || 'gemini-3.1-flash-lite';
    const targetPipeline = pipeline || 'Enterprise-RAG-v2';

    console.log(`[ORCHESTRATOR] Initiating test run for model: ${selectedModel}`);

    const inferenceResult = await executeInference(prompt, modelConfig);

    if (inferenceResult.provider === 'Unsupported') {
      return res.status(400).json({
        success: false,
        error: 'Unsupported model. Select a supported model.'
      });
    }

    if ((inferenceResult.output || '').startsWith('Error generating response')) {
      console.error('[ORCHESTRATOR] Inference failed; nothing saved.');
      return res.status(503).json({
        success: false,
        error: 'The model provider failed. Try again later. Nothing was saved.'
      });
    }

    const judged = await judgeFaithfulness(prompt, inferenceResult.output, groundTruth);
    const metrics = calculateEvaluationMetrics(
      prompt,
      inferenceResult.output,
      groundTruth,
      judged
    );

    if (dryRun === true) {
      return res.status(200).json({
        success: true,
        dryRun: true,
        judgeUsed: judged !== null,
        model: selectedModel,
        output: inferenceResult.output,
        accuracy: metrics.accuracy,
        faithfulnessScore: metrics.faithfulnessScore,
        hallucinationScore: metrics.hallucinationScore,
        verdict: metrics.verdict
      });
    }

    const logPayload = {
      created_at: new Date().toISOString(),
      prompt_text: prompt,
      response_output: inferenceResult.output || 'No output text generated',
      model: selectedModel,
      model_name: selectedModel,
      pipeline: targetPipeline,
      accuracy: metrics.accuracy,
      geval_cot_score: metrics.gEvalCoTScore,
      hallucination_score: metrics.hallucinationScore,
      faithfulness_score: metrics.faithfulnessScore,
      answer_relevance: metrics.answerRelevanceScore,
      security_score: metrics.securityScore,
      log_level: metrics.verdict === 'PASSED' ? 'SUCCESS' : 'FAILED',
      message: `Evaluation run completed for ${selectedModel}. Verdict: ${metrics.verdict}`
    };

    let database;

    try {
      database = requireSupabaseAdmin();
    } catch (configError) {
      console.error('[ORCHESTRATOR] Database client unavailable:', configError.message);
      return res.status(502).json({
        success: false,
        error: 'Evaluation could not be saved because database access is unavailable.'
      });
    }

    let dbError;

    try {
      const result = await database
        .from('evaluation_logs')
        .insert([logPayload]);

      dbError = result?.error || null;
    } catch (insertError) {
      console.error('[ORCHESTRATOR] Database insert threw an exception:', insertError.message);
      return res.status(502).json({
        success: false,
        error: 'Evaluation could not be saved. Please try again later.'
      });
    }

    if (dbError) {
      console.error('[ORCHESTRATOR] Database insert failed:', dbError.message);
      return res.status(502).json({
        success: false,
        error: 'Evaluation could not be saved. Please try again later.'
      });
    }

    console.log('[ORCHESTRATOR] Evaluation successfully saved to database.');

    return res.status(200).json({
      success: true,
      provider: inferenceResult.provider || 'Google Gemini',
      model: selectedModel,
      pipeline: targetPipeline,
      output: inferenceResult.output,
      accuracy: metrics.accuracy,
      gEvalCoTScore: metrics.gEvalCoTScore,
      hallucinationScore: metrics.hallucinationScore,
      faithfulnessScore: metrics.faithfulnessScore,
      answerRelevanceScore: metrics.answerRelevanceScore,
      securityScore: metrics.securityScore,
      verdict: metrics.verdict,
      timestamp: logPayload.created_at
    });
  } catch (err) {
    console.error('[ORCHESTRATOR ERROR]', err);
    return res.status(500).json({
      success: false,
      error: 'Evaluation failed due to an internal server error.'
    });
  }
}
