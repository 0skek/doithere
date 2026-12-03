import { useCallback, useEffect, useRef } from 'react';
import { newJob, useJobs, type Job } from './Results';
import { BATCH_CONCURRENCY, runLimited } from '../lib/imageClient';

/**
 * Shared batch runner for multi-file tools.
 * - Each job carries a generation number; a result is only applied if the job
 *   hasn't been re-queued since. Adding files never cancels files in flight,
 *   and a settings change supersedes every older run cleanly.
 * - Settings changes re-run all jobs, debounced.
 */
export function useBatch<S>(process: (job: Job, settings: S) => Promise<Partial<Job>>, settings: S, initialFiles: File[]) {
  const { jobs, setJobs, patch } = useJobs();
  const gen = useRef(new Map<string, number>());
  const counter = useRef(0);
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const run = useCallback(
    (list: Job[]) => {
      const s = settingsRef.current;
      const mine = new Map(list.map((j) => [j.id, ++counter.current]));
      mine.forEach((g, id) => gen.current.set(id, g));
      const current = (id: string) => gen.current.get(id) === mine.get(id);

      runLimited(list, BATCH_CONCURRENCY(), async (job) => {
        if (!current(job.id)) return;
        patch(job.id, { status: 'working', out: undefined, error: undefined, note: undefined });
        try {
          const result = await process(job, s);
          if (current(job.id)) patch(job.id, { ...result, status: 'done' });
        } catch (e) {
          if (current(job.id)) patch(job.id, { status: 'error', error: (e as Error).message || 'Something went wrong.' });
        }
      });
    },
    [patch, process],
  );

  const add = useCallback(
    (files: File[]) => {
      const fresh = files.map(newJob);
      setJobs((js) => [...js, ...fresh]);
      run(fresh);
    },
    [run, setJobs],
  );

  const clear = useCallback(() => {
    gen.current.clear();
    setJobs([]);
  }, [setJobs]);

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const key = JSON.stringify(settings);
  const firstKey = useRef(key);
  useEffect(() => {
    if (key === firstKey.current) return;
    firstKey.current = key;
    const t = setTimeout(() => run(jobsRef.current), 450);
    return () => clearTimeout(t);
  }, [key, run]);

  return { jobs, add, clear };
}
