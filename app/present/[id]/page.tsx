import Presenter from '@/components/Presenter';

export default async function PresentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <Presenter deckId={id} />;
}
