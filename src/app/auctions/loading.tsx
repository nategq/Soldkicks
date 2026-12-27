// Scoped to a segment that cannot 404. A root loading.tsx streams a 200
// before notFound() can run, turning unknown URLs into soft 404s.
export {default} from '@/components/PageLoading';
