/** Which day is the reader on, and when was it last published? The page says; the header shows it. */
export const dayStamp = $state<{ date: string | null; updatedAt: string | null }>({
	date: null,
	updatedAt: null
});
